import test from 'node:test';
import assert from 'node:assert/strict';
import { sortedChats, collections, chapterOrder, sharedCount } from '../ui/archive.js';

function sample(owner, file, date, rating, activity, group = false) {
    return { session: { owner, group, file }, archived_at: date, rating,
        name: group ? 'Studio' : 'Ada', alias: group ? '' : 'Garden',
        chat: { title: 'Sunset', last_mes: activity } };
}

const rows = [
    sample('a.png','first',40,null,10),
    sample('b.json','third',20,5,30,true),
    sample('a.png','second',20,5,20),
    sample('a.png','fourth',30,5,5),
];
const list = (order, query = '') => sortedChats(rows, query, order).map(r => r.session.file);

test('ratings put unrated last and break ties by archive date and stable session', () => {
    assert.deepEqual(list('rating'), ['fourth','second','third','first']);
    assert.equal(rows[0].session.file, 'first');
});

test('archive date and activity remain independent', () => {
    assert.deepEqual(list('date'), ['first','fourth','second','third']);
    assert.deepEqual(list('activity'), ['third','second','first','fourth']);
});

test('matches aliases, titles, character and group names without collapsing identical titles', () => {
    assert.deepEqual(list('date',' STUDIO '), ['third']);
    assert.deepEqual(list('date','garden'), list('date','Ada'));
    assert.equal(list('date','garden').length, 3);
    assert.equal(list('date','sunset').length, 4);
    assert.equal(list('date','unknown').length, 0);
});

test('a collection keeps its alias, identities, independent score and latest dates', () => {
    const [solo,group] = collections(rows.map(r=>({...r,collection_rating:r.session.group?2:4})));
    assert.equal(solo.items.length,3);
    assert.equal(solo.chat.title,'Garden');
    assert.equal(solo.rating,4);
    assert.equal(solo.chat.last_mes,20);
    assert.equal(solo.archived_at,40);
    assert.equal(group.rating,2);
    assert.equal(group.items[0].rating,5);
    assert.equal(group.chat.title,'Studio');
});

test('chapter order follows recorded parents, including nested forks, without looping', () => {
    const fork={...rows[3],parent_file:'first'};
    const child={...rows[2],parent_file:'fourth'};
    assert.deepEqual(chapterOrder([child,fork,rows[0]]),[rows[0],fork,child]);
    const cycle={...rows[0],parent_file:'second'};
    assert.equal(new Set(chapterOrder([cycle,child,fork])).size,3);
});

test('fold only identical recorded prefixes or bridges and retain uncertain text', () => {
    const source={messages:['A','B','C']};
    const branch={version:1,start:0,count:2,operation:'fork'};
    const child={header:{chat_metadata:{rt_branch:branch}},messages:['A','B','X']};
    assert.equal(sharedCount(source,child),2);
    child.messages[1]='changed';
    assert.equal(sharedCount(source,child),0);
    Object.assign(branch,{operation:'wipe',start:2,count:1});
    child.messages=['C','D'];
    assert.equal(sharedCount(source,child),1);
    assert.equal(sharedCount({messages:['A','B','C','D']},child),0);
    assert.equal(sharedCount(source,{messages:['C','D']}),0);
    branch.count=300;
    assert.equal(sharedCount(source,child),0);
});
