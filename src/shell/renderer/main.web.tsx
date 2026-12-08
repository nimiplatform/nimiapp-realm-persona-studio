import { mountStudio } from './mount-studio.js';

const dispose = mountStudio();
if (import.meta.hot) import.meta.hot.dispose(dispose);
