import './control.css';
import { ControlApp } from './app';

const root = document.getElementById('control-root');
if (root) {
  const app = new ControlApp(root);
  void app.init();
}
