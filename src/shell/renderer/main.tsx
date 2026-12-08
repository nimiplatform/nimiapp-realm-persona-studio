import { installNimiShellRuntimeBridge } from '@nimiplatform/kit/shell/renderer/bridge';
import { mountStudio } from './mount-studio.js';

installNimiShellRuntimeBridge();
const dispose = mountStudio();
if (import.meta.hot) import.meta.hot.dispose(dispose);
