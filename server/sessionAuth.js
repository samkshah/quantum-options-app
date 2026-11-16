import { createHash } from 'node:crypto';

export const POSITION_SESSION_COOKIE = 'quantum_positions_session';

export const hashPositionSessionToken = (token) => createHash('sha256').update(token).digest('hex');

export const readPositionSessionToken = (request) => {
  const header = request.headers.cookie || '';
  const entry = header.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${POSITION_SESSION_COOKIE}=`));
  if (!entry) return '';
  try {
    return decodeURIComponent(entry.slice(POSITION_SESSION_COOKIE.length + 1));
  } catch {
    return '';
  }
};

export const isPositionSessionAuthenticated = async (request, repository) => {
  const token = readPositionSessionToken(request);
  return token ? repository.hasSession(hashPositionSessionToken(token)) : false;
};
