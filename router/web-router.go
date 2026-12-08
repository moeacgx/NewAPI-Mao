package router

import (
	"embed"
	"io"
	"net/http"
	"path"
	"regexp"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/gin-contrib/gzip"
	"github.com/gin-contrib/static"
	"github.com/gin-gonic/gin"
)

// ThemeAssets holds the embedded dashboard frontend assets.
type ThemeAssets struct {
	DefaultBuildFS   embed.FS
	DefaultIndexPage []byte
	ClassicBuildFS   embed.FS
	ClassicIndexPage []byte
	WaveBuildFS      embed.FS
	WaveIndexPage    []byte
}

type WebAssets = ThemeAssets

type themeIndexAssetPaths struct {
	js  string
	css string
}

// currentWebAssetPaths maps a frontend theme to the fingerprint-hashed entry
// assets referenced by that theme's index page.
type currentWebAssetPaths map[string]themeIndexAssetPaths

// Vite (Classic) emits /assets/index-<hash>.js while Rsbuild (Default and
// Wave) emits /static/js/index.<hash>.js; both forms must resolve so a cached
// document keeps working after the site theme changes.
var (
	indexJSAssetPattern  = regexp.MustCompile(`/(?:assets|static/js)/index[-.][^"']+\.js`)
	indexCSSAssetPattern = regexp.MustCompile(`/(?:assets|static/css)/index[-.][^"']+\.css`)
)

func SetWebRouter(router *gin.Engine, assets ThemeAssets, pluginDispatcher ...gin.HandlerFunc) {
	// Wave is embedded from its own build directory. Older builds (and tests)
	// may not provide it; only mount the filesystem when an index page exists.
	var waveFS static.ServeFileSystem
	if len(assets.WaveIndexPage) > 0 {
		waveFS = common.EmbedFolder(assets.WaveBuildFS, "web/wave/dist")
	}
	setMultiThemeWebRouter(
		router,
		common.EmbedFolder(assets.DefaultBuildFS, "web/dist"),
		assets.DefaultIndexPage,
		common.EmbedFolder(assets.ClassicBuildFS, "web/classic/dist"),
		assets.ClassicIndexPage,
		waveFS,
		assets.WaveIndexPage,
		pluginDispatcher...,
	)
}

// setWebRouter serves a single build for every theme. It backs backend-only
// builds and tests where both themes resolve to the same filesystem.
func setWebRouter(router *gin.Engine, frontendFS static.ServeFileSystem, indexPage []byte) {
	setThemeWebRouter(router, frontendFS, indexPage, frontendFS, indexPage)
}

// setThemeWebRouter keeps the historical two-theme entry point used by tests
// and any caller that only ships Default and Classic.
func setThemeWebRouter(router *gin.Engine, defaultFS static.ServeFileSystem, defaultIndexPage []byte, classicFS static.ServeFileSystem, classicIndexPage []byte, pluginDispatcher ...gin.HandlerFunc) {
	setMultiThemeWebRouter(router, defaultFS, defaultIndexPage, classicFS, classicIndexPage, nil, nil, pluginDispatcher...)
}

func setMultiThemeWebRouter(router *gin.Engine, defaultFS static.ServeFileSystem, defaultIndexPage []byte, classicFS static.ServeFileSystem, classicIndexPage []byte, waveFS static.ServeFileSystem, waveIndexPage []byte, pluginDispatcher ...gin.HandlerFunc) {
	frontendFS := common.NewThemeAwareFS(defaultFS, classicFS, waveFS)
	defaultIndexPage = prepareSiteIndexPage(defaultIndexPage)
	classicIndexPage = prepareSiteIndexPage(classicIndexPage)
	// prepareSiteIndexPage(nil) still yields a metadata-only document, so only
	// prepare a Wave page that actually exists; otherwise keep it empty and let
	// selectThemeIndexPage fall back to Default.
	if len(waveIndexPage) > 0 {
		waveIndexPage = prepareSiteIndexPage(waveIndexPage)
	}
	currentAssets := currentWebAssetPaths{
		"default": {
			js:  findIndexAssetPath(defaultIndexPage, indexJSAssetPattern),
			css: findIndexAssetPath(defaultIndexPage, indexCSSAssetPattern),
		},
		"classic": {
			js:  findIndexAssetPath(classicIndexPage, indexJSAssetPattern),
			css: findIndexAssetPath(classicIndexPage, indexCSSAssetPattern),
		},
		"wave": {
			js:  findIndexAssetPath(waveIndexPage, indexJSAssetPattern),
			css: findIndexAssetPath(waveIndexPage, indexCSSAssetPattern),
		},
	}

	router.Use(middleware.StatsMiddleware())
	router.Use(gzip.Gzip(gzip.DefaultCompression))
	router.Use(middleware.GlobalWebRateLimitWithAssetChecker(func(request *http.Request) bool {
		return isRealStaticWebAssetRequest(request, frontendFS)
	}))
	router.Use(middleware.Cache())
	router.Use(serveSiteIndexForRoot(defaultIndexPage, classicIndexPage, waveIndexPage))
	router.Use(static.Serve("/", frontendFS))
	handlers := append([]gin.HandlerFunc{pathAwareCORS()}, pluginDispatcher...)
	router.NoRoute(append(handlers, func(c *gin.Context) {
		c.Set(middleware.RouteTagKey, "web")
		if serveCurrentIndexAssetFallback(c, frontendFS, currentAssets) {
			return
		}
		requestPath := c.Request.URL.Path
		if requestPath == "/assets" || strings.HasPrefix(requestPath, "/assets/") ||
			requestPath == "/static" || strings.HasPrefix(requestPath, "/static/") {
			// 缺失的构建资源不得回退为应用 HTML，也不得缓存错误响应。
			c.Header("Cache-Control", "no-store")
			controller.RelayNotFound(c)
			return
		}
		if strings.HasPrefix(c.Request.RequestURI, "/v1") || strings.HasPrefix(c.Request.RequestURI, "/api") {
			controller.RelayNotFound(c)
			return
		}
		c.Header("Cache-Control", "no-cache")
		c.Data(http.StatusOK, "text/html; charset=utf-8", renderSiteIndexPage(selectThemeIndexPage(defaultIndexPage, classicIndexPage, waveIndexPage)))
	})...)
}

// selectThemeIndexPage returns the index page for the currently selected
// frontend theme. Unknown themes (and a Wave selection without a Wave build)
// fall back to Default so existing sites keep serving.
func selectThemeIndexPage(defaultIndexPage, classicIndexPage, waveIndexPage []byte) []byte {
	switch common.GetTheme() {
	case "classic":
		return classicIndexPage
	case "wave":
		if len(waveIndexPage) > 0 {
			return waveIndexPage
		}
	}
	return defaultIndexPage
}

func serveSiteIndexForRoot(defaultIndexPage, classicIndexPage, waveIndexPage []byte) gin.HandlerFunc {
	return func(c *gin.Context) {
		requestPath := c.Request.URL.Path
		if (c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead) ||
			(requestPath != "/" && requestPath != "/index.html") {
			c.Next()
			return
		}
		c.Set(middleware.RouteTagKey, "web")
		c.Header("Cache-Control", "no-cache")
		c.Data(http.StatusOK, "text/html; charset=utf-8", renderSiteIndexPage(selectThemeIndexPage(defaultIndexPage, classicIndexPage, waveIndexPage)))
		c.Abort()
	}
}

func findIndexAssetPath(indexPage []byte, pattern *regexp.Regexp) string {
	return pattern.FindString(string(indexPage))
}

// currentIndexAssetPath resolves a request for another theme's fingerprint
// entry asset to the equivalent asset of the selected theme. This keeps a
// cached HTML document working after the site theme changes.
func currentIndexAssetPath(requestPath string, assets currentWebAssetPaths) string {
	selected := assets[common.GetTheme()]
	if requestPath == "" || selected.js == "" || selected.css == "" {
		return ""
	}
	for _, paths := range assets {
		switch requestPath {
		case paths.js:
			if requestPath != selected.js {
				return selected.js
			}
			return ""
		case paths.css:
			if requestPath != selected.css {
				return selected.css
			}
			return ""
		}
	}
	return ""
}

func serveCurrentIndexAssetFallback(c *gin.Context, frontendFS static.ServeFileSystem, assets currentWebAssetPaths) bool {
	requestPath := c.Request.URL.Path
	currentPath := currentIndexAssetPath(requestPath, assets)
	if currentPath == "" || currentPath == requestPath {
		return false
	}
	file, err := frontendFS.Open(currentPath)
	if err != nil {
		return false
	}
	defer file.Close()
	data, err := io.ReadAll(file)
	if err != nil {
		return false
	}
	contentType := "application/octet-stream"
	if strings.HasSuffix(currentPath, ".js") {
		contentType = "text/javascript; charset=utf-8"
	} else if strings.HasSuffix(currentPath, ".css") {
		contentType = "text/css; charset=utf-8"
	}
	c.Header("Cache-Control", "no-cache")
	c.Data(http.StatusOK, contentType, data)
	return true
}

func isRealStaticWebAssetRequest(request *http.Request, frontendFS static.ServeFileSystem) bool {
	if request == nil || request.URL == nil || frontendFS == nil {
		return false
	}
	if request.Method != http.MethodGet && request.Method != http.MethodHead {
		return false
	}
	extension := strings.ToLower(path.Ext(request.URL.Path))
	if extension == "" || extension == ".html" || extension == ".htm" {
		return false
	}
	return frontendFS.Exists("/", request.URL.Path)
}
