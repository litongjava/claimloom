async function get(path) {
  const response = await fetch('/api/testnet' + path);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Unable to read this snapshot.');
  return data;
}

export const discover = () => get('');
export const inspect = id => get('/' + encodeURIComponent(id));
