import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

test('each locked external crate has a notice with valid text references', () => {
    const notices = read('THIRD_PARTY_LICENSES.txt');
    const index = notices.split('----- [1] -----')[0];
    const packages = read('Cargo.lock').split('[[package]]').filter(block => /^source = /m.test(block))
        .map(block => ['name', 'version'].map(key => block.match(new RegExp('^' + key + ' = "([^"]+)"', 'm'))[1]).join(' '));
    const rows = index.split('\n').filter(row => row.includes(' | ['));
    assert.ok(packages.length > 0);
    assert.deepEqual(rows.slice(1).map(row => row.split(' | ')[0]).sort(), packages.sort());
    for (const row of rows) {
        for (const id of row.split(' | ')[2].split(' ')) assert.ok(notices.includes('----- ' + id + ' -----'), row);
    }
});

test('release packages carry the project license and third-party notices', () => {
    assert.match(read('LICENSE'), /GNU AFFERO GENERAL PUBLIC LICENSE[\s\S]*END OF TERMS AND CONDITIONS/);
    assert.match(read('THIRD_PARTY.md'), /AGPL-3.0-or-later/);
    for (const workflow of ['release', 'release-macos-linux']) {
        assert.match(read('.github/workflows/' + workflow + '.yml'), /cp LICENSE THIRD_PARTY\.md THIRD_PARTY_LICENSES\.txt /);
    }
});
