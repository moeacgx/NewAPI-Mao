package model

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm/schema"
)

const (
	snapshotBlockSize  = 512 << 10
	snapshotBlockLimit = 128 << 20
)

// 行按列顺序连续编码。保留驱动值的类型，特别是 SQLite 同一列内的 TEXT、
// BLOB 和 NULL，以及 MySQL 以字节串返回的 DECIMAL、大整数。禁止经浮点 JSON 中转。
const (
	snapshotNull byte = iota
	snapshotInt
	snapshotUint
	snapshotFloat
	snapshotFalse
	snapshotTrue
	snapshotText
	snapshotBytes
	snapshotTime
)

// 账务日志与高频消费共用主键，筛选后编号很稀疏。放大账务区间，避免每笔
// 充值生成一个小对象。区间内仍按大小切块，缺号不会改变下一个区间的边界。
func (s *snapshotSpec) anchor(r snapshotRow) int64 {
	ledger := s.isLog() && s.scope == snapshotCore
	if s.dialect == common.DatabaseTypeClickHouse {
		if ledger {
			return r.number("created_at") / snapshotDay
		}
		return r.number("created_at") / 3600
	}
	if s.auto == "" {
		return 0
	}
	if ledger {
		return r.number(s.auto) / (1024 * 1024)
	}
	return r.number(s.auto) / 1024
}

func (s *snapshotSpec) blockHeader(anchor int64, ordinal int) []byte {
	// 将块绑定到版本、引擎、分段、表、列和顺序，拒绝不同表或不同位置的合法块互换。
	header := "NAPI-SQL-1/" + string(s.dialect) + "/" + s.scope + "/" + s.name + "/" + strings.Join(s.columns, ",") + "/"
	return binary.AppendUvarint(binary.AppendVarint([]byte(header), anchor), uint64(ordinal))
}

type snapshotEncoder struct {
	spec    *snapshotSpec
	table   SnapshotTable
	emit    func([]byte) (string, error)
	block   []byte
	scratch []byte
	anchor  int64
	ordinal int
}

func (e *snapshotEncoder) flush() error {
	if len(e.block) == 0 {
		return nil
	}
	digest, err := e.emit(e.block)
	if err != nil {
		return err
	}
	if !validSnapshotHash(digest) {
		return errors.New("写入快照块返回的摘要无效")
	}
	e.table.Blocks = append(e.table.Blocks, digest)
	e.table.Anchors = append(e.table.Anchors, e.anchor)
	e.ordinal++
	e.block = nil
	return nil
}

func (e *snapshotEncoder) append(r snapshotRow) error {
	anchor := e.spec.anchor(r)
	if anchor != e.anchor {
		if err := e.flush(); err != nil {
			return err
		}
		e.anchor, e.ordinal = anchor, 0
	}
	// 行不跨块，极大行单独发出。先编码这一行，避免误把前一块的长度计入上限。
	data := e.scratch[:0]
	for i, value := range r.values {
		if err := checkSnapshotField(e.spec.fields[i], value); err != nil {
			return fmt.Errorf("第 %d 行: %w", e.table.Rows+1, err)
		}
		var err error
		data, err = appendSnapshotValue(data, value)
		if err != nil {
			return err
		}
		if len(data) > snapshotBlockLimit {
			return errors.New("单行快照超过 128 MiB")
		}
	}
	if len(e.block)+len(data) > snapshotBlockSize {
		if err := e.flush(); err != nil {
			return err
		}
	}
	if len(e.block) == 0 {
		e.block = e.spec.blockHeader(e.anchor, e.ordinal)
	}
	if len(e.block)+len(data) > snapshotBlockLimit {
		return errors.New("单行快照超过 128 MiB")
	}
	e.block = append(e.block, data...)
	if cap(data) <= snapshotBlockSize {
		e.scratch = data
	}
	e.table.Rows++
	if len(e.block) >= snapshotBlockSize {
		return e.flush()
	}
	return nil
}

func appendSnapshotValue(dst []byte, v any) ([]byte, error) {
	switch x := v.(type) {
	case nil:
		return append(dst, snapshotNull), nil
	case bool:
		if x {
			return append(dst, snapshotTrue), nil
		}
		return append(dst, snapshotFalse), nil
	case int64:
		return binary.AppendVarint(append(dst, snapshotInt), x), nil
	case int32: // ClickHouse 的计数列
		return binary.AppendVarint(append(dst, snapshotInt), int64(x)), nil
	case uint8:
		return binary.AppendVarint(append(dst, snapshotInt), int64(x)), nil
	case uint64:
		return binary.AppendUvarint(append(dst, snapshotUint), x), nil
	case float32:
		return binary.LittleEndian.AppendUint64(append(dst, snapshotFloat), math.Float64bits(float64(x))), nil
	case float64:
		return binary.LittleEndian.AppendUint64(append(dst, snapshotFloat), math.Float64bits(x)), nil
	case time.Time:
		b, err := x.MarshalBinary()
		if err != nil {
			return nil, err
		}
		dst = binary.AppendUvarint(append(dst, snapshotTime), uint64(len(b)))
		return append(dst, b...), nil
	case string:
		if len(x) > snapshotBlockLimit-len(dst) {
			return nil, errors.New("快照文本超过块上限")
		}
		dst = binary.AppendUvarint(append(dst, snapshotText), uint64(len(x)))
		return append(dst, x...), nil
	case []byte:
		if len(x) > snapshotBlockLimit-len(dst) {
			return nil, errors.New("快照字段超过块上限")
		}
		dst = binary.AppendUvarint(append(dst, snapshotBytes), uint64(len(x)))
		return append(dst, x...), nil
	default:
		return nil, fmt.Errorf("不支持的数据库字段类型 %T", v)
	}
}

func decodeSnapshotValue(src []byte) (any, []byte, error) {
	if len(src) == 0 {
		return nil, nil, errors.New("行数据被截断")
	}
	tag, src := src[0], src[1:]
	switch tag {
	case snapshotNull:
		return nil, src, nil
	case snapshotFalse, snapshotTrue:
		return tag == snapshotTrue, src, nil
	case snapshotInt:
		n, size := binary.Varint(src)
		if size > 0 {
			return n, src[size:], nil
		}
	case snapshotUint:
		n, size := binary.Uvarint(src)
		if size > 0 {
			return n, src[size:], nil
		}
	case snapshotFloat:
		if len(src) >= 8 {
			return math.Float64frombits(binary.LittleEndian.Uint64(src)), src[8:], nil
		}
	case snapshotText, snapshotBytes, snapshotTime:
		n, size := binary.Uvarint(src)
		if size <= 0 || n > uint64(len(src)-size) {
			break
		}
		end := size + int(n)
		raw := src[size:end:end]
		if tag == snapshotText {
			return string(raw), src[end:], nil
		}
		if tag == snapshotBytes {
			return raw, src[end:], nil
		}
		var instant time.Time
		if instant.UnmarshalBinary(raw) == nil {
			return instant, src[end:], nil
		}
	}
	return nil, nil, errors.New("字段类型或长度无效")
}

type snapshotRow struct {
	*snapshotSpec
	values []any
}

// 可选列缺失与 NULL 都没有可读值。必需列在建立白名单时单独验证。
func (r snapshotRow) value(column string) any {
	index, ok := r.index[column]
	if !ok || index < 0 || index >= len(r.values) {
		return nil
	}
	return r.values[index]
}

func (r snapshotRow) set(column string, value any) error {
	index, ok := r.index[column]
	if !ok || index < 0 || index >= len(r.values) {
		return fmt.Errorf("快照行缺少列 %s", column)
	}
	r.values[index] = value
	return nil
}

func (r snapshotRow) text(column string) string {
	v := r.value(column)
	switch x := v.(type) {
	case nil:
		return ""
	case string:
		return x
	case []byte:
		return string(x)
	default:
		return fmt.Sprint(x)
	}
}

func (r snapshotRow) number(column string) int64 {
	switch x := r.value(column).(type) {
	case nil:
		return 0
	case int64:
		return x
	case int32:
		return int64(x)
	}
	n, err := strconv.ParseInt(r.text(column), 10, 64)
	if err != nil {
		return 0
	}
	return n
}

// MySQL 文本协议把整数作为字节串返回。校验时必须精确可解析，不能把
// 超出范围的资金值或损坏的关联编号当成合法的 0。
func validSnapshotInteger(value any, unsigned bool) bool {
	var text string
	switch v := value.(type) {
	case int32:
		return !unsigned || v >= 0
	case uint8:
		return true
	case int64:
		return !unsigned || v >= 0
	case uint64:
		return unsigned || v <= math.MaxInt64
	case []byte:
		text = string(v)
	case string:
		text = v
	default:
		return false
	}
	if unsigned {
		_, err := strconv.ParseUint(text, 10, 64)
		return err == nil
	}
	_, err := strconv.ParseInt(text, 10, 64)
	return err == nil
}

func checkSnapshotField(field *schema.Field, value any) error {
	if value == nil && (field.PrimaryKey || field.NotNull) {
		return fmt.Errorf("%s 列缺少必要值", field.DBName)
	}
	kind := field.GORMDataType
	if value != nil && (kind == schema.Int || kind == schema.Uint) && !validSnapshotInteger(value, kind == schema.Uint) {
		return fmt.Errorf("%s 列不是有效整数", field.DBName)
	}
	return nil
}

// 数字主键在导出时已经排序，流式验证无需保存整张表。复合主键和文本主键
// 的排序取决于源库排序规则，只检查重复。MergeTree 允许多条日志的 id 同为零。
type snapshotKeys struct {
	previous int64
	started  bool
	seen     map[string]bool
}

func (k *snapshotKeys) verify(row snapshotRow, sequence int64) error {
	if row.dialect == common.DatabaseTypeClickHouse {
		return nil
	}
	if row.auto != "" {
		id, err := strconv.ParseInt(row.text(row.auto), 10, 64)
		if err != nil || (k.started && id <= k.previous) || id > sequence {
			return errors.New("自增主键顺序或序列无效")
		}
		k.started, k.previous = true, id
		return nil
	}
	if k.seen == nil {
		k.seen = make(map[string]bool)
	}
	var key []byte
	for _, column := range row.primary {
		key = strconv.AppendQuote(key, row.text(column))
	}
	if k.seen[string(key)] {
		return errors.New("快照中存在重复主键")
	}
	k.seen[string(key)] = true
	return nil
}

func (state *snapshotState) readTable(ctx context.Context, spec *snapshotSpec, table SnapshotTable, load func(string) ([]byte, error), target *snapshotRestore) error {
	var count int64
	var keys snapshotKeys
	row := snapshotRow{spec, make([]any, len(spec.columns))}
	part := 0
	for ordinal, hash := range table.Blocks {
		anchor := table.Anchors[ordinal]
		if ordinal > 0 && table.Anchors[ordinal-1] == anchor {
			part++
		} else {
			part = 0
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		block, err := load(hash)
		if err != nil {
			return err
		}
		rest, ok := bytes.CutPrefix(block, spec.blockHeader(anchor, part))
		if !ok || len(rest) == 0 || len(block) > snapshotBlockLimit {
			return fmt.Errorf("第 %d 块的标识或大小无效", ordinal+1)
		}
		var batch [][]any
		for len(rest) > 0 {
			if err := ctx.Err(); err != nil {
				return err
			}
			if count >= table.Rows {
				return errors.New("行数超过清单声明")
			}
			start := rest
			for i, field := range spec.fields {
				value, tail, err := decodeSnapshotValue(rest)
				if err != nil {
					return fmt.Errorf("第 %d 行 %s 列: %w", count+1, field.DBName, err)
				}
				if err := checkSnapshotField(field, value); err != nil {
					return fmt.Errorf("第 %d 行: %w", count+1, err)
				}
				row.values[i], rest = value, tail
			}
			count++
			if spec.anchor(row) != anchor {
				return errors.New("记录不属于声明的分块区间")
			}
			if err := keys.verify(row, table.Sequence); err != nil {
				return err
			}
			keep, err := state.accept(row, table.SummaryDays, start[:len(start)-len(rest)])
			if err != nil {
				return fmt.Errorf("第 %d 行: %w", count, err)
			}
			if target != nil && keep {
				batch = append(batch, row.values)
				row.values = make([]any, len(spec.columns))
			}
			if len(batch) > 0 && (len(batch) >= 2048 || len(rest) == 0) {
				if err := target.write(ctx, spec, batch); err != nil {
					return err
				}
				batch = nil
			}
		}
	}
	if count != table.Rows {
		return fmt.Errorf("应有 %d 行，实际读取 %d 行", table.Rows, count)
	}
	return ctx.Err()
}
