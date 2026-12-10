import test from 'node:test';
import assert from 'node:assert/strict';
import {
  effectiveCollaboratorRole,
  computeCollaboratorMenuPosition,
} from '../document-collaborator-list.js';

test('effectiveCollaboratorRole resolves owner, direct role, and inherited role', () => {
  assert.equal(effectiveCollaboratorRole({ is_owner: true }), 'manager');
  assert.equal(effectiveCollaboratorRole({ invited: true, role: 'reader' }), 'reader');
  assert.equal(effectiveCollaboratorRole({ invited: true, role: 'editor' }), 'editor');
  assert.equal(effectiveCollaboratorRole({ invited: true, role: 'manager' }), 'manager');
  assert.equal(effectiveCollaboratorRole({ invited: true, role: 'reader', inherited_role: 'editor' }), 'editor');
  assert.equal(effectiveCollaboratorRole({ invited: false, inherited_role: 'manager' }), 'manager');
  assert.equal(effectiveCollaboratorRole({ invited: true, can_edit: true }), 'editor');
  assert.equal(effectiveCollaboratorRole({ invited: true, can_edit: false }), 'reader');
});

test('computeCollaboratorMenuPosition right-aligns below trigger and flips above near bottom', () => {
  const below = computeCollaboratorMenuPosition(
    { left: 1090, right: 1162, top: 340, bottom: 368 },
    { width: 268, height: 240 },
    { width: 1500, height: 900 },
  );
  assert.deepEqual(below, { left: 894, top: 374 });

  // Near bottom of viewport -> flips above anchor
  const above = computeCollaboratorMenuPosition(
    { left: 1090, right: 1162, top: 760, bottom: 788 },
    { width: 268, height: 240 },
    { width: 1500, height: 900 },
  );
  assert.deepEqual(above, { left: 894, top: 514 });

  // Narrow viewport -> clamps left >= 8
  const clamped = computeCollaboratorMenuPosition(
    { left: 120, right: 192, top: 200, bottom: 228 },
    { width: 268, height: 240 },
    { width: 360, height: 800 },
  );
  assert.deepEqual(clamped, { left: 8, top: 234 });
});
