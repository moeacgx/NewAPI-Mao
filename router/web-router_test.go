package router

import (
	"html"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/gin-contrib/static"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	htmlparser "golang.org/x/net/html"
)

func TestIsRealStaticWebAssetRequest(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "assets"), 0o755); err != nil {
		t.Fatalf("create assets directory: %v", err)
	}
	if err := os.WriteFile(filepath.Join(root, "assets", "app.js"), []byte("app"), 0o600); err != nil {
		t.Fatalf("write asset: %v", err)
	}
	if err := os.WriteFile(filepath.Join(root, "index.html"), []byte("index"), 0o600); err != nil {
		t.Fatalf("write index: %v", err)
	}
	frontendFS := static.LocalFile(root, false)

	tests := []struct {
		name   string
		method string
		path   string
		want   bool
	}{
		{name: "existing GET asset", method: http.MethodGet, path: "/assets/app.js", want: true},
		{name: "existing HEAD asset", method: http.MethodHead, path: "/assets/app.js", want: true},
		{name: "missing asset", method: http.MethodGet, path: "/assets/missing.js"},
		{name: "asset write", method: http.MethodPost, path: "/assets/app.js"},
		{name: "html", method: http.MethodGet, path: "/index.html"},
		{name: "spa route", method: http.MethodGet, path: "/dashboard"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			request := httptest.NewRequest(test.method, test.path, nil)
			if got := isRealStaticWebAssetRequest(request, frontendFS); got != test.want {
				t.Fatalf("isRealStaticWebAssetRequest() = %v, want %v", got, test.want)
			}
		})
	}
}

func TestSetWebRouterStatsBoundary(t *testing.T) {
	gin.SetMode(gin.TestMode)
	engine := gin.New()

	type observation struct {
		activeConnections int64
		routeTag          string
	}
	observations := make(map[string]observation)
	recordObservation := func(c *gin.Context) {
		routeTag, _ := c.Get(middleware.RouteTagKey)
		routeTagString, _ := routeTag.(string)
		observations[c.Request.URL.Path] = observation{
			activeConnections: middleware.GetStats().ActiveConnections,
			routeTag:          routeTagString,
		}
	}
	countedHandler := func(c *gin.Context) {
		recordObservation(c)
		c.Status(http.StatusNoContent)
	}

	relayRouter := engine.Group("/relay")
	relayRouter.Use(middleware.StatsMiddleware(), middleware.RouteTag("relay"))
	relayRouter.GET("/stats", countedHandler)

	videoRouter := engine.Group("/video")
	videoRouter.Use(middleware.StatsMiddleware(), middleware.RouteTag("relay"))
	videoRouter.GET("/stats", countedHandler)

	setWebRouter(engine, static.LocalFile(t.TempDir(), false), []byte("index"))
	engine.Use(func(c *gin.Context) {
		c.Next()
		if c.Request.URL.Path == "/web-stats" {
			recordObservation(c)
		}
	})

	baseline := middleware.GetStats().ActiveConnections
	tests := []struct {
		name       string
		path       string
		statusCode int
		routeTag   string
	}{
		{name: "web", path: "/web-stats", statusCode: http.StatusOK, routeTag: "web"},
		{name: "relay", path: "/relay/stats", statusCode: http.StatusNoContent, routeTag: "relay"},
		{name: "video", path: "/video/stats", statusCode: http.StatusNoContent, routeTag: "relay"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, test.path, nil))

			require.Equal(t, test.statusCode, recorder.Code)
			observed, ok := observations[test.path]
			require.True(t, ok, "route handler did not record an observation")
			require.Equal(t, baseline+1, observed.activeConnections)
			require.Equal(t, test.routeTag, observed.routeTag)
			require.Equal(t, baseline, middleware.GetStats().ActiveConnections)
		})
	}
}

func TestSetWebRouterServesSelectedThemeIndexAndCachedAssetFallback(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousTheme := common.GetTheme()
	t.Cleanup(func() { common.SetTheme(previousTheme) })

	defaultRoot := t.TempDir()
	classicRoot := t.TempDir()
	require.NoError(t, os.MkdirAll(filepath.Join(defaultRoot, "assets"), 0o755))
	require.NoError(t, os.MkdirAll(filepath.Join(classicRoot, "assets"), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(defaultRoot, "assets", "index-default.js"), []byte("default-js"), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(defaultRoot, "assets", "index-default.css"), []byte("default-css"), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(classicRoot, "assets", "index-classic.js"), []byte("classic-js"), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(classicRoot, "assets", "index-classic.css"), []byte("classic-css"), 0o600))

	engine := gin.New()
	setThemeWebRouter(
		engine,
		static.LocalFile(defaultRoot, false),
		[]byte(`<script src="/assets/index-default.js"></script><link rel="stylesheet" href="/assets/index-default.css">default-index`),
		static.LocalFile(classicRoot, false),
		[]byte(`<script src="/assets/index-classic.js"></script><link rel="stylesheet" href="/assets/index-classic.css">classic-index`),
	)

	common.SetTheme("classic")
	classicIndex := httptest.NewRecorder()
	engine.ServeHTTP(classicIndex, httptest.NewRequest(http.MethodGet, "/dashboard", nil))
	require.Equal(t, http.StatusOK, classicIndex.Code)
	require.Contains(t, classicIndex.Body.String(), "classic-index")

	cachedDefaultAsset := httptest.NewRecorder()
	engine.ServeHTTP(cachedDefaultAsset, httptest.NewRequest(http.MethodGet, "/assets/index-default.js", nil))
	require.Equal(t, http.StatusOK, cachedDefaultAsset.Code)
	require.Equal(t, "classic-js", cachedDefaultAsset.Body.String())
	require.Equal(t, "no-cache", cachedDefaultAsset.Header().Get("Cache-Control"))

	common.SetTheme("default")
	cachedClassicAsset := httptest.NewRecorder()
	engine.ServeHTTP(cachedClassicAsset, httptest.NewRequest(http.MethodGet, "/assets/index-classic.css", nil))
	require.Equal(t, http.StatusOK, cachedClassicAsset.Code)
	require.Equal(t, "default-css", cachedClassicAsset.Body.String())
}

func TestSetThemeWebRouterStaticAssetCachePolicy(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousTheme := common.GetTheme()
	previousRateLimit := common.GlobalWebRateLimitEnable
	common.GlobalWebRateLimitEnable = false
	t.Cleanup(func() {
		common.SetTheme(previousTheme)
		common.GlobalWebRateLimitEnable = previousRateLimit
	})

	roots := map[string]string{"default": t.TempDir(), "classic": t.TempDir()}
	for theme, root := range roots {
		require.NoError(t, os.MkdirAll(filepath.Join(root, "assets"), 0o755))
		for _, extension := range []string{"js", "css"} {
			require.NoError(t, os.WriteFile(filepath.Join(root, "assets", "index-"+theme+"."+extension), []byte(theme+"-"+extension), 0o600))
		}
	}
	require.NoError(t, os.MkdirAll(filepath.Join(roots["default"], "static", "js", "async"), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(roots["default"], "static", "js", "async", "3369.current.js"), []byte("export {}"), 0o600))
	engine := gin.New()
	setThemeWebRouter(
		engine,
		static.LocalFile(roots["default"], false),
		[]byte(`<script src="/assets/index-default.js"></script><link rel="stylesheet" href="/assets/index-default.css">`),
		static.LocalFile(roots["classic"], false),
		[]byte(`<script src="/assets/index-classic.js"></script><link rel="stylesheet" href="/assets/index-classic.css">`),
	)

	for _, theme := range []string{"default", "classic"} {
		t.Run(theme, func(t *testing.T) {
			common.SetTheme(theme)
			for _, method := range []string{http.MethodGet, http.MethodHead} {
				for _, assetPath := range []string{
					"/assets/index-previous.css", "/assets/index-previous.js?refresh=1",
					"/static/js/async/3369.previous.js", "/static/css/async/5542.previous.css?refresh=1",
				} {
					t.Run(method+assetPath, func(t *testing.T) {
						request := httptest.NewRequest(method, assetPath, nil)
						recorder := httptest.NewRecorder()
						engine.ServeHTTP(recorder, request)

						require.Equal(t, http.StatusNotFound, recorder.Code)
						assert.Equal(t, "no-store", recorder.Header().Get("Cache-Control"))
						assert.Contains(t, recorder.Header().Get("Content-Type"), "application/json")
						if method == http.MethodGet {
							assert.JSONEq(t, `{"error":{"message":"Invalid URL (GET `+request.URL.Path+`)","type":"invalid_request_error","param":"","code":""}}`, recorder.Body.String())
						}
					})
				}
			}

			for _, route := range []string{"/dashboard/overview", "/static-guide", "/assets-guide"} {
				recorder := httptest.NewRecorder()
				engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, route, nil))
				require.Equal(t, http.StatusOK, recorder.Code, "%s", route)
				assert.Equal(t, "no-cache", recorder.Header().Get("Cache-Control"))
				assert.Contains(t, recorder.Header().Get("Content-Type"), "text/html")
			}
			if theme == "default" {
				recorder := httptest.NewRecorder()
				engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/static/js/async/3369.current.js", nil))
				require.Equal(t, http.StatusOK, recorder.Code)
				assert.Equal(t, "max-age=604800", recorder.Header().Get("Cache-Control"))
				assert.Contains(t, recorder.Header().Get("Content-Type"), "javascript")
				assert.Equal(t, "export {}", recorder.Body.String())
			}

			otherTheme := "classic"
			if theme == "classic" {
				otherTheme = "default"
			}
			for _, extension := range []string{"js", "css"} {
				t.Run("existing-"+extension, func(t *testing.T) {
					recorder := httptest.NewRecorder()
					engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/assets/index-"+theme+"."+extension, nil))
					require.Equal(t, http.StatusOK, recorder.Code)
					assert.Equal(t, "max-age=604800", recorder.Header().Get("Cache-Control"))
					assert.Equal(t, theme+"-"+extension, recorder.Body.String())
				})
				t.Run("theme-fallback-"+extension, func(t *testing.T) {
					recorder := httptest.NewRecorder()
					engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/assets/index-"+otherTheme+"."+extension, nil))
					require.Equal(t, http.StatusOK, recorder.Code)
					assert.Equal(t, "no-cache", recorder.Header().Get("Cache-Control"))
					assert.Equal(t, theme+"-"+extension, recorder.Body.String())
				})
			}
		})
	}
}

func TestSetThemeWebRouterRendersCurrentSiteMetadataForEveryHtmlEntry(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousTheme := common.GetTheme()
	previousOptions := common.OptionMap
	t.Cleanup(func() {
		common.SetTheme(previousTheme)
		common.OptionMapRWMutex.Lock()
		common.OptionMap = previousOptions
		common.OptionMapRWMutex.Unlock()
	})

	common.OptionMapRWMutex.Lock()
	common.OptionMap = map[string]string{
		"SystemName":        `门户 & <站点> "name"`,
		"SystemDescription": `中文描述 & <script>alert("x")</script> 'quoted'`,
	}
	common.OptionMapRWMutex.Unlock()

	defaultPage := `<!doctype html><html><head><title>Old title</title><meta name="title" content="Old title"><meta name="description" content="Static English description"><meta property="og:title" content="Old title"><meta property="og:site_name" content="Old title"><meta property="og:description" content="Static English description"><meta name="generator" content="NewAPI-Mao"></head><body><svg><title>SVG title</title></svg><script id="analytics">window.analyticsLoaded = true</script></body></html>`
	classicPage := strings.Replace(defaultPage, "Old title", "Old Classic title", 1)
	defaultRoot := t.TempDir()
	classicRoot := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(defaultRoot, "index.html"), []byte(defaultPage), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(classicRoot, "index.html"), []byte(classicPage), 0o600))

	engine := gin.New()
	setThemeWebRouter(engine, static.LocalFile(defaultRoot, false), []byte(defaultPage), static.LocalFile(classicRoot, false), []byte(classicPage))
	nameEscaped := html.EscapeString(`门户 & <站点> "name"`)
	descriptionEscaped := html.EscapeString(`中文描述 & <script>alert("x")</script> 'quoted'`)
	descriptionTag := regexp.MustCompile(`(?i)<meta\b[^>]*\bname="description"[^>]*>`)
	ogDescriptionTag := regexp.MustCompile(`(?i)<meta\b[^>]*\bproperty="og:description"[^>]*>`)

	for _, theme := range []string{"default", "classic"} {
		common.SetTheme(theme)
		for _, path := range []string{"/", "/index.html", "/console/log"} {
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, path, nil))
			body := recorder.Body.String()
			require.Equal(t, http.StatusOK, recorder.Code, "%s %s", theme, path)
			assert.Equal(t, "no-cache", recorder.Header().Get("Cache-Control"), "%s %s", theme, path)
			assert.Equal(t, 1, strings.Count(strings.ToLower(body), "<!doctype html>"), "%s %s", theme, path)
			assert.Equal(t, 1, strings.Count(strings.ToLower(body), "<html"), "%s %s", theme, path)
			assert.Equal(t, 1, strings.Count(strings.ToLower(body), "<head"), "%s %s", theme, path)
			document, parseErr := htmlparser.Parse(strings.NewReader(body))
			require.NoError(t, parseErr)
			head := findTestHTMLHead(document)
			require.NotNil(t, head)
			headTitleCount := 0
			descriptionValues := []string{}
			ogDescriptionValues := []string{}
			for child := head.FirstChild; child != nil; child = child.NextSibling {
				if child.Type == htmlparser.ElementNode && child.Data == "title" {
					headTitleCount++
				}
				if child.Type == htmlparser.ElementNode && child.Data == "meta" {
					attributes := map[string]string{}
					for _, attribute := range child.Attr {
						attributes[attribute.Key] = attribute.Val
					}
					if attributes["name"] == "description" {
						descriptionValues = append(descriptionValues, attributes["content"])
					}
					if attributes["property"] == "og:description" {
						ogDescriptionValues = append(ogDescriptionValues, attributes["content"])
					}
				}
			}
			assert.Equal(t, 1, headTitleCount, "%s %s", theme, path)
			assert.Equal(t, []string{`中文描述 & <script>alert("x")</script> 'quoted'`}, descriptionValues, "%s %s", theme, path)
			assert.Equal(t, descriptionValues, ogDescriptionValues, "%s %s", theme, path)
			assert.Contains(t, body, "<title>"+nameEscaped+"</title>", "%s %s", theme, path)
			assert.Contains(t, body, `name="title" content="`+nameEscaped+`"`, "%s %s", theme, path)
			assert.Contains(t, body, `property="og:title" content="`+nameEscaped+`"`, "%s %s", theme, path)
			assert.Contains(t, body, `property="og:site_name" content="`+nameEscaped+`"`, "%s %s", theme, path)
			assert.Contains(t, body, `name="generator" content="NewAPI-Mao"`)
			assert.Contains(t, body, `<title>SVG title</title>`)
			assert.Contains(t, body, `<script id="analytics">window.analyticsLoaded = true</script>`)
			assert.NotContains(t, body, `content="Static English description"`)
			assert.NotContains(t, body, `<script>alert("x")</script>`)
			assert.Contains(t, body, descriptionEscaped)
			assert.Len(t, descriptionTag.FindAllString(body, -1), 1, "%s %s", theme, path)
			assert.Len(t, ogDescriptionTag.FindAllString(body, -1), 1, "%s %s", theme, path)
		}
	}

	common.OptionMapRWMutex.Lock()
	common.OptionMap["SystemName"] = `Updated & "safe"`
	common.OptionMap["SystemDescription"] = "更新后的中文描述"
	common.OptionMapRWMutex.Unlock()
	common.SetTheme("classic")
	updated := httptest.NewRecorder()
	engine.ServeHTTP(updated, httptest.NewRequest(http.MethodGet, "/", nil))
	assert.Contains(t, updated.Body.String(), `<title>Updated &amp; &#34;safe&#34;</title>`)
	assert.Contains(t, updated.Body.String(), `content="更新后的中文描述"`)

	common.OptionMapRWMutex.Lock()
	common.OptionMap["SystemDescription"] = ""
	common.OptionMapRWMutex.Unlock()
	cleared := httptest.NewRecorder()
	engine.ServeHTTP(cleared, httptest.NewRequest(http.MethodGet, "/index.html", nil))
	assert.Empty(t, descriptionTag.FindAllString(cleared.Body.String(), -1))
	assert.Empty(t, ogDescriptionTag.FindAllString(cleared.Body.String(), -1))
	assert.NotContains(t, cleared.Body.String(), "Static English description")
	assert.Contains(t, cleared.Body.String(), "<title>Updated &amp; &#34;safe&#34;</title>")
	assert.Equal(t, "no-cache", cleared.Header().Get("Cache-Control"))
}

func findTestHTMLHead(node *htmlparser.Node) *htmlparser.Node {
	if node.Type == htmlparser.ElementNode && node.Data == "head" {
		return node
	}
	for child := node.FirstChild; child != nil; child = child.NextSibling {
		if head := findTestHTMLHead(child); head != nil {
			return head
		}
	}
	return nil
}

func TestSetRouterRedirectStatsBoundary(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousMasterNode := common.IsMasterNode
	common.IsMasterNode = false
	t.Cleanup(func() { common.IsMasterNode = previousMasterNode })
	t.Setenv("FRONTEND_BASE_URL", "https://frontend.example.test")
	engine := gin.New()
	SetRouter(engine, WebAssets{})

	baseline := middleware.GetStats().ActiveConnections
	writer := &blockingResponseWriter{
		ResponseWriter: httptest.NewRecorder(),
		started:        make(chan struct{}),
		release:        make(chan struct{}),
	}
	released := false
	defer func() {
		if !released {
			close(writer.release)
		}
	}()
	done := make(chan struct{})
	go func() {
		request := httptest.NewRequest(http.MethodGet, "/v1/missing", nil)
		request.Header.Set("Origin", "https://third-party.example")
		engine.ServeHTTP(writer, request)
		close(done)
	}()

	select {
	case <-writer.started:
	case <-time.After(time.Second):
		require.FailNow(t, "redirect did not reach response writer")
	}
	require.Equal(t, baseline+1, middleware.GetStats().ActiveConnections)
	close(writer.release)
	released = true
	select {
	case <-done:
	case <-time.After(time.Second):
		require.FailNow(t, "redirect request did not finish")
	}
	require.Equal(t, http.StatusMovedPermanently, writer.ResponseWriter.(*httptest.ResponseRecorder).Code)
	require.Equal(t, baseline, middleware.GetStats().ActiveConnections)
}

type blockingResponseWriter struct {
	http.ResponseWriter
	started chan struct{}
	release chan struct{}
	once    sync.Once
}

func (w *blockingResponseWriter) WriteHeader(statusCode int) {
	w.once.Do(func() { close(w.started) })
	<-w.release
	w.ResponseWriter.WriteHeader(statusCode)
}

func TestSetMultiThemeWebRouterServesWaveIndexAndAssetFallback(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousTheme := common.GetTheme()
	t.Cleanup(func() { common.SetTheme(previousTheme) })
	roots := map[string]string{"default": t.TempDir(), "classic": t.TempDir(), "wave": t.TempDir()}
	for theme, root := range roots {
		require.NoError(t, os.MkdirAll(filepath.Join(root, "assets"), 0o755))
		require.NoError(t, os.WriteFile(filepath.Join(root, "assets", "index-"+theme+".js"), []byte(theme+"-js"), 0o600))
		require.NoError(t, os.WriteFile(filepath.Join(root, "assets", "index-"+theme+".css"), []byte(theme+"-css"), 0o600))
		require.NoError(t, os.MkdirAll(filepath.Join(root, "static", "js"), 0o755))
		require.NoError(t, os.MkdirAll(filepath.Join(root, "static", "css"), 0o755))
		require.NoError(t, os.WriteFile(filepath.Join(root, "static", "js", "index."+theme+".js"), []byte(theme+"-js"), 0o600))
		require.NoError(t, os.WriteFile(filepath.Join(root, "static", "css", "index."+theme+".css"), []byte(theme+"-css"), 0o600))
	}
	page := func(theme string) []byte {
		if theme == "wave" {
			return []byte(`<script src="/static/js/index.` + theme + `.js"></script><link rel="stylesheet" href="/static/css/index.` + theme + `.css">` + theme + `-index`)
		}
		return []byte(`<script src="/assets/index-` + theme + `.js"></script><link rel="stylesheet" href="/assets/index-` + theme + `.css">` + theme + `-index`)
	}
	engine := gin.New()
	setMultiThemeWebRouter(
		engine,
		static.LocalFile(roots["default"], false),
		page("default"),
		static.LocalFile(roots["classic"], false),
		page("classic"),
		static.LocalFile(roots["wave"], false),
		page("wave"),
	)

	common.SetTheme("wave")
	waveRoot := httptest.NewRecorder()
	engine.ServeHTTP(waveRoot, httptest.NewRequest(http.MethodGet, "/", nil))
	require.Equal(t, http.StatusOK, waveRoot.Code)
	require.Contains(t, waveRoot.Body.String(), "wave-index")

	waveRoute := httptest.NewRecorder()
	engine.ServeHTTP(waveRoute, httptest.NewRequest(http.MethodGet, "/dashboard", nil))
	require.Equal(t, http.StatusOK, waveRoute.Code)
	require.Contains(t, waveRoute.Body.String(), "wave-index")

	cachedClassicAsset := httptest.NewRecorder()
	engine.ServeHTTP(cachedClassicAsset, httptest.NewRequest(http.MethodGet, "/assets/index-classic.js", nil))
	require.Equal(t, http.StatusOK, cachedClassicAsset.Code)
	require.Equal(t, "wave-js", cachedClassicAsset.Body.String())

	common.SetTheme("default")
	cachedWaveAsset := httptest.NewRecorder()
	engine.ServeHTTP(cachedWaveAsset, httptest.NewRequest(http.MethodGet, "/static/css/index.wave.css", nil))
	require.Equal(t, http.StatusOK, cachedWaveAsset.Code)
	require.Equal(t, "default-css", cachedWaveAsset.Body.String())

	// Rsbuild entry assets (Default and Wave) use the /static/js layout.
	cachedStaticWaveAsset := httptest.NewRecorder()
	engine.ServeHTTP(cachedStaticWaveAsset, httptest.NewRequest(http.MethodGet, "/static/js/index.wave.js", nil))
	require.Equal(t, http.StatusOK, cachedStaticWaveAsset.Code)
	require.Equal(t, "default-js", cachedStaticWaveAsset.Body.String())
}

func TestWaveSelectionFallsBackToDefaultWhenBuildIsMissing(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousTheme := common.GetTheme()
	t.Cleanup(func() { common.SetTheme(previousTheme) })

	defaultPage := []byte(`<html><head></head><body><div id="theme-marker">default-index</div><script src="/assets/index-default.js"></script></body></html>`)
	classicPage := []byte(`<html><head></head><body><div id="theme-marker">classic-index</div><script src="/assets/index-classic.js"></script></body></html>`)
	common.SetTheme("wave")
	assert.Equal(t, defaultPage, selectThemeIndexPage(defaultPage, classicPage, nil))
	assert.Equal(t, defaultPage, selectThemeIndexPage(defaultPage, classicPage, []byte{}))

	root := t.TempDir()
	require.NoError(t, os.MkdirAll(filepath.Join(root, "assets"), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(root, "assets", "index-default.js"), []byte("default-js"), 0o600))

	engine := gin.New()
	setThemeWebRouter(
		engine,
		static.LocalFile(root, false),
		defaultPage,
		static.LocalFile(root, false),
		classicPage,
	)
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/", nil))
	require.Equal(t, http.StatusOK, recorder.Code)
	require.Contains(t, recorder.Body.String(), "default-index")
}
