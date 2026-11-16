const apiBaseUrl = (import.meta.env.VITE_API_URL || import.meta.env.VITE_POSITIONS_API_URL || '').replace(/\/+$/, '');
const API_PATH = `${apiBaseUrl}/api/positions`;

const request = async (path, { method = 'GET', body } = {}) => {
  let response;
  try {
    response = await fetch(`${API_PATH}${path}`, {
      method,
      credentials: 'include',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw new Error('Positions backend is unavailable. Check that the API is running and configured.');
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`Positions backend returned an invalid response (${response.status})`);
  }
  if (!response.ok) throw new Error(data?.error || `Positions backend returned ${response.status}`);
  return data;
};

const requestCsv = async (path, { method = 'GET', body, responseType = 'blob' } = {}) => {
  let response;
  try {
    response = await fetch(`${API_PATH}${path}`, {
      method,
      credentials: 'include',
      headers: body === undefined ? undefined : { 'Content-Type': 'text/csv' },
      body
    });
  } catch {
    throw new Error('Positions backend is unavailable. Check that the API is running and configured.');
  }

  if (!response.ok) {
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error(`Positions backend returned an invalid response (${response.status})`);
    }
    throw new Error(data?.error || `Positions backend returned ${response.status}`);
  }
  return responseType === 'json' ? response.json() : response.blob();
};

export const positionsService = {
  getSession: () => request('/auth/session'),
  login: (password) => request('/auth/login', { method: 'POST', body: { password } }),
  logout: () => request('/auth/logout', { method: 'POST', body: {} }),
  list: (status = 'all') => request(`?status=${encodeURIComponent(status)}`),
  importCsv: (file) => requestCsv('/import', { method: 'POST', body: file, responseType: 'json' }),
  exportCsv: () => requestCsv('/export.csv'),
  create: (position) => request('', { method: 'POST', body: position }),
  update: (id, position) => request(`/${encodeURIComponent(id)}`, { method: 'PUT', body: position }),
  close: (id, details) => request(`/${encodeURIComponent(id)}/close`, { method: 'POST', body: details })
};
