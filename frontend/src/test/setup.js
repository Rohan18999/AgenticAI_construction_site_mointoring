import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';

// jsdom has no layout engine; recharts' ResponsiveContainer warns unless sized.
globalThis.ResizeObserver =
  globalThis.ResizeObserver ||
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

Object.defineProperty(globalThis.HTMLElement.prototype, 'offsetWidth', {
  configurable: true,
  value: 800,
});
Object.defineProperty(globalThis.HTMLElement.prototype, 'offsetHeight', {
  configurable: true,
  value: 300,
});
