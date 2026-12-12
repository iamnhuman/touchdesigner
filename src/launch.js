// The browser treats file: documents as opaque origins. Use classic scripts
// there and the editable ES modules on the development server.
(() => {
  const error = document.getElementById('error');
  const showError = message => {
    error.hidden = false;
    error.textContent = message;
  };
  if (location.protocol === 'file:') {
    const script = document.createElement('script');
    script.src = document.currentScript.dataset.local;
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
