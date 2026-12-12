// Only the project server maps /assets to public. Static hosting, including
// a repository subdirectory, can use the same relative paths as file: URLs.
(async () => {
  const error = document.getElementById('error');
  const bundle = document.currentScript.dataset.local;
  const showError = message => {
    error.hidden = false;
    error.textContent = message;
  };
  let modules = false;
  if (location.protocol !== 'file:' && /^\/(index\.html)?$/.test(location.pathname)) {
    try {
      const check = await fetch('/assets/flow.bin', {method:'HEAD'});
      modules = check.ok && check.headers.get('content-type')?.startsWith('application/octet-stream');
    } catch { /* The relative bundle does not require the development server. */ }
  }
  if (!modules) {
    const script = document.createElement('script');
    script.src = bundle;
    script.onerror = () => {
      showError('Не найдена локальная сборка. В папке проекта выполни npm run build или ');
      const link = document.createElement('a');
      link.href = 'http://127.0.0.1:5180/';
      link.textContent = 'открой запущенный сервер';
      error.append(link);
    };
    document.head.append(script);
  } else {
    import('./app.js').catch(e => showError('Не удалось запустить сцену. ' + e.message));
  }
})();
