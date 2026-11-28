import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deviceLabel } from './models.ts';

test('deviceLabel names the backend and the vendor, never the exact card', () => {
  assert.equal(deviceLabel({ deviceType: 'cpu', kind: 'cpu', description: 'AMD Ryzen 9 7950X' }), 'CPU');
  assert.equal(
    deviceLabel({ deviceType: 'gpu', kind: 'vulkan', description: 'NVIDIA GeForce RTX 4060 Ti' }),
    'Vulkan · NVIDIA GPU',
  );
  assert.equal(deviceLabel({ deviceType: 'gpu', kind: 'metal', description: 'Apple M3 Pro' }), 'Metal · Apple GPU');
  assert.equal(deviceLabel({ deviceType: 'igpu', kind: 'vulkan', description: 'AMD Radeon 780M' }), 'Vulkan · AMD GPU');
  assert.equal(deviceLabel({ deviceType: 'gpu', kind: 'sycl', description: 'Unknown' }), 'sycl · GPU');
});
