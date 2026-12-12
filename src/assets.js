export const mediaUrl = name => '/assets/' + name;

export async function readBinary(path, signal) {
  const response = await fetch(path, { signal });
  if (!response.ok) throw Error('Не удалось прочитать ' + path);
  return response.arrayBuffer();
}

export async function loadShader(name) {
  const response = await fetch(new URL(name, import.meta.url));
  if (!response.ok) throw Error('Не удалось загрузить ' + name);
  return response.text();
}
