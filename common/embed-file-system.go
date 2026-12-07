package common

import (
	"embed"
	"io/fs"
	"net/http"
	"os"

	"github.com/gin-contrib/static"
)

// Credit: https://github.com/gin-contrib/static/issues/19

type embedFileSystem struct {
	http.FileSystem
}

func (e *embedFileSystem) Exists(prefix string, path string) bool {
	_, err := e.Open(path)
	if err != nil {
		return false
	}
	return true
}

func (e *embedFileSystem) Open(name string) (http.File, error) {
	if name == "/" {
		// This will make sure the index page goes to NoRouter handler,
		// which will use the replaced index bytes with analytic codes.
		return nil, os.ErrNotExist
	}
	return e.FileSystem.Open(name)
}

func EmbedFolder(fsEmbed embed.FS, targetPath string) static.ServeFileSystem {
	efs, err := fs.Sub(fsEmbed, targetPath)
	if err != nil {
		panic(err)
	}
	return &embedFileSystem{
		FileSystem: http.FS(efs),
	}
}

type themeAwareFileSystem struct {
	defaultFS static.ServeFileSystem
	classicFS static.ServeFileSystem
	waveFS    static.ServeFileSystem
}

func (t *themeAwareFileSystem) selected() static.ServeFileSystem {
	switch GetTheme() {
	case "classic":
		if t.classicFS != nil {
			return t.classicFS
		}
	case "wave":
		if t.waveFS != nil {
			return t.waveFS
		}
	}
	return t.defaultFS
}

func (t *themeAwareFileSystem) Exists(prefix string, path string) bool {
	selected := t.selected()
	return selected != nil && selected.Exists(prefix, path)
}

func (t *themeAwareFileSystem) Open(name string) (http.File, error) {
	selected := t.selected()
	if selected == nil {
		return nil, os.ErrNotExist
	}
	return selected.Open(name)
}

// NewThemeAwareFS 按当前主题选择前端构建产物。classicFS 与 waveFS 允许为空，
// 为空时回退到 Default，确保旧的调用方（只传入两套构建）行为不变。
func NewThemeAwareFS(defaultFS, classicFS static.ServeFileSystem, waveFS ...static.ServeFileSystem) static.ServeFileSystem {
	fs := &themeAwareFileSystem{defaultFS: defaultFS, classicFS: classicFS}
	if len(waveFS) > 0 {
		fs.waveFS = waveFS[0]
	}
	return fs
}
