/* ---------- install as an app ---------- */
import { installApp, installState } from '../core/pwa.js';
import { toast } from '../ui/toast.js';
import { go } from '../shell/render.js';
import { S } from '../core/store.js';
import { A } from './actions.js';

A.installApp = async () => {
  if (installState() !== 'available') {
    S.ui.settings = 'app';
    return go('settings');
  }
  if (await installApp()) toast('Installing — the app opens in its own window');
};
