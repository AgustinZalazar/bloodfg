import test from 'node:test';
import assert from 'node:assert/strict';
import { join, usual } from '../path.mjs';

test('the PATH of the app: the shell first, nothing twice, nothing of the AppImage', () => {
  assert.equal(join(['/a:/b', '/b:/usr/bin', '/c'], ':'), '/a:/b:/usr/bin:/c');
  assert.equal(join(['', '/tmp/.mount_x/usr/bin:/usr/bin:/tmp/.mount_x:/tmp/.mount_xy'], ':', '/tmp/.mount_x'), '/usr/bin:/tmp/.mount_xy');
  assert.ok(usual('/home/a', 'linux').includes('/home/a/.local/bin')); assert.ok(usual('C:\\Users\\a', 'win32').includes('C:\\Users\\a\\.local\\bin'));
});
