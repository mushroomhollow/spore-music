import axios from 'axios';
import { getDeviceToken } from '../modules/auth/deviceToken';

// Device ID: unique identifier for this browser/device
// Generated once, stored in localStorage
function getDeviceId() {
  let id = localStorage.getItem('spore_device_id');
  if (!id) {
    id = crypto.randomUUID ? crypto.randomUUID() :
      'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const r = Math.random() * 16 | 0;
        return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
      });
    localStorage.setItem('spore_device_id', id);
  }
  return id;
}

const apiBaseUrl = '/api';

const api = axios.create({
  baseURL: apiBaseUrl,
  withCredentials: true,
});

// Attach device_id + device token to every request
api.interceptors.request.use(config => {
  config.headers['X-Device-ID'] = getDeviceId();
  const deviceToken = getDeviceToken();
  if (deviceToken) {
    config.headers['X-Device-Token'] = deviceToken;
  }
  return config;
});

export default api;
