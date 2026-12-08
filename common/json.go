package common

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"unicode/utf8"
)

func Unmarshal(data []byte, v any) error {
	return json.Unmarshal(data, v)
}

func UnmarshalJsonStr(data string, v any) error {
	return json.Unmarshal(StringToByteSlice(data), v)
}

func DecodeJson(reader io.Reader, v any) error {
	return json.NewDecoder(reader).Decode(v)
}

func DecodeUniqueJSONObject(reader io.Reader, fields map[string]any) error {
	decoder := json.NewDecoder(reader)
	start, err := decoder.Token()
	if err != nil || start != json.Delim('{') {
		return errors.New("expected JSON object")
	}
	seen := make(map[string]bool, len(fields))
	for decoder.More() {
		token, err := decoder.Token()
		name, isString := token.(string)
		target, allowed := fields[name]
		if err != nil || !isString || !allowed || seen[name] {
			return errors.New("invalid or duplicate JSON field")
		}
		seen[name] = true
		var value json.RawMessage
		if err := decoder.Decode(&value); err != nil {
			return err
		}
		if bytes.Equal(value, []byte("null")) {
			return errors.New("null JSON field")
		}
		if err := Unmarshal(value, target); err != nil {
			return err
		}
	}
	end, err := decoder.Token()
	if err != nil || end != json.Delim('}') {
		return errors.New("expected end of JSON object")
	}
	if _, err := decoder.Token(); err != io.EOF {
		return errors.New("unexpected trailing JSON data")
	}
	return nil
}

func Marshal(v any) ([]byte, error) {
	return json.Marshal(v)
}

// WriteJsonStringBytes writes a valid UTF-8 byte stream directly as a JSON
// string without copying the whole payload through string conversion or HTML escaping.
func WriteJsonStringBytes(writer io.Writer, data []byte) error {
	if writer == nil {
		return errors.New("JSON string writer is nil")
	}
	if !utf8.Valid(data) {
		return errors.New("JSON string input is not valid UTF-8")
	}
	if _, err := io.WriteString(writer, `"`); err != nil {
		return err
	}
	start := 0
	for index, value := range data {
		var escaped string
		switch value {
		case '\\':
			escaped = `\\`
		case '"':
			escaped = `\"`
		case '\b':
			escaped = `\b`
		case '\f':
			escaped = `\f`
		case '\n':
			escaped = `\n`
		case '\r':
			escaped = `\r`
		case '\t':
			escaped = `\t`
		default:
			if value < 0x20 {
				escaped = `\u00` + string("0123456789abcdef"[value>>4]) + string("0123456789abcdef"[value&0x0f])
			}
		}
		if escaped == "" {
			continue
		}
		if start < index {
			if _, err := writer.Write(data[start:index]); err != nil {
				return err
			}
		}
		if _, err := io.WriteString(writer, escaped); err != nil {
			return err
		}
		start = index + 1
	}
	if start < len(data) {
		if _, err := writer.Write(data[start:]); err != nil {
			return err
		}
	}
	_, err := io.WriteString(writer, `"`)
	return err
}

func GetJsonType(data json.RawMessage) string {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) == 0 {
		return "unknown"
	}
	firstChar := trimmed[0]
	switch firstChar {
	case '{':
		return "object"
	case '[':
		return "array"
	case '"':
		return "string"
	case 't', 'f':
		return "boolean"
	case 'n':
		return "null"
	default:
		return "number"
	}
}

// JsonRawMessageToString returns JSON strings as their decoded value and other JSON values as raw text.
func JsonRawMessageToString(data json.RawMessage) string {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return ""
	}
	if trimmed[0] != '"' {
		return string(trimmed)
	}
	var value string
	if err := Unmarshal(trimmed, &value); err != nil {
		return string(trimmed)
	}
	return value
}
