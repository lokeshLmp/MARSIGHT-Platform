(function () {
  var theme = 'dark'
  try {
    var saved = localStorage.getItem('marsight-theme')
    if (saved === 'light' || saved === 'dark') {
      theme = saved
    }
  } catch (_) {
    // Ignore storage access failures; default remains dark.
  }
  var root = document.documentElement
  root.dataset.theme = theme
  root.style.colorScheme = theme
  var meta = document.querySelector('meta[name="theme-color"]')
  if (meta) {
    meta.setAttribute('content', theme === 'light' ? '#e9e2d5' : '#070a10')
  }
})()
