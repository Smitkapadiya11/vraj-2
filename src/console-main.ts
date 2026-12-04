// Standalone builder console (/console.html). ?sim=1 simulates other brokers working, for live demos.
import { mountConsole } from './sales/console';
import { startSimulator } from './sales/store';

const root = document.getElementById('app')!;
root.classList.add('standalone');
const q = new URLSearchParams(location.search);
mountConsole(root, { startTab: (q.get('tab') as 'overview') || 'overview' });
if (q.has('sim')) startSimulator(6000);
