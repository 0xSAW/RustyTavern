/**
 * Repro + regression harness for the reasoning/think parser.
 * Loads the real functions out of app.js and exercises them — no jsdom needed
 * because the parser is pure string work.
 */
import { readFileSync } from 'node:fs';

const APP = new URL('../ui/app.js', import.meta.url);
const src = readFileSync(APP, 'utf8');
const start = src.indexOf('function esc(s) {');
const end = src.indexOf('async function fileToPngBytes(');
const stripStart = src.indexOf('function stripThinkingTags(raw) {');
const stripEnd = src.indexOf('function resolveUserMsgPersona(');
if (start < 0 || end < 0 || stripStart < 0 || stripEnd < 0) {
    throw new Error('could not locate the formatting helpers in app.js');
}
const slice = `${src.slice(start, end)}
${src.slice(stripStart, stripEnd)}`;

const state = {
    formatting: {
        reasoning_auto_parse: true,
        reasoning_auto_expand: false,
        reasoning: { prefix: '<think>', suffix: '</think>' },
        instruct: null,
    },
    activeChar: null,
    selectedChar: null,
    settings: { user_name: 'Saw' },
};

const app = new Function(
    'state',
    'getActivePersona',
    `${slice}
     return { esc, formatRichTextSegment, renderMessageText, stripThinkingTags, buildReasoningPanelHtml };`,
)(state, () => ({ name: 'Saw' }));

const fmt = (text, opts = {}) => app.formatRichTextSegment(text, { streaming: false, allowDetails: true, ...opts });
const live = (text) => fmt(text, { streaming: true });

const IMG = '![scene](data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==)';
const ZW = '\u200b';
const OPEN = `<${ZW}think>`;
const CLOSE = `<${ZW}/think>`;

const MARKER = /<\/?(?:think|thinking|thought|reasoning)\b/i;
const hasPanel = (html) => /class="rt-think-box"/.test(html);
const panelBodies = (html) => [...html.matchAll(/<div class="rt-think-body">([\s\S]*?)<\/div>/g)].map((m) => m[1]);
const visibleText = (html) => html.replace(/<[^>]+>/g, '').replace(/@@RTMEDIA\d+@@/g, '');

let pass = 0;
const failures = [];
function ok(cond, label, detail) {
    if (cond) pass += 1;
    else failures.push(detail ? `${label} — ${String(detail).slice(0, 160)}` : label);
}

/* ── 1. closed block, finished message ──────────────────────────── */
{
    const html = fmt('<think>I should describe the hall.</think>The hall is cold.');
    ok(hasPanel(html), 'closed block produces a reasoning panel');
    ok(!MARKER.test(html), 'closed block leaves no raw marker');
    ok(html.includes('The hall is cold.'), 'scene text survives the block');
    ok(panelBodies(html)[0]?.includes('I should describe the hall.'), 'thought body kept inside the panel');
}

/* ── 2. unclosed block, mid-stream ──────────────────────────────── */
{
    const html = live('<think>I should describe the hall.');
    ok(hasPanel(html), 'unclosed block while streaming shows a panel');
    ok(html.includes('Thinking'), 'unclosed block is labelled as live thinking');
    ok(!MARKER.test(html), 'unclosed block leaves no marker');
}

/* ── 3. partial closing tag (the screenshot shape) ──────────────── */
{
    const html = live(`<think>caption ${IMG}\nThe hall is cold.</think`);
    ok(hasPanel(html), 'partial closing tag keeps the panel');
    ok(!MARKER.test(html), 'partial closing tag never prints a marker');
    ok(/rt-msg-media/.test(html), 'image inside a partial block still renders as media');
}

/* ── 4. the same on the finished path ───────────────────────────── */
{
    const html = fmt(`<think>caption ${IMG}\nThe hall is cold.</think`);
    ok(hasPanel(html), 'finished reply with an unclosed tag still shows a panel');
    ok(!MARKER.test(html), 'finished reply leaks no raw marker');
}

/* ── 5. tag variants ────────────────────────────────────────────── */
{
    state.formatting.reasoning_auto_expand = true;
    const stream = live('<think>' + 'draft '.repeat(5000));
    ok(!/<details[^>]* open/.test(stream), 'streaming thoughts never auto-expand');
    ok(!/<details[^>]* open/.test(live('<think>plan</think>partial')), 'thought stays closed while answer streams');
    const complete = fmt('<think>plan</think>answer', { trace: { thought_tokens: 42 } });
    ok(complete.includes('42 tok') && complete.includes(' open>'), 'completed thought shows provider tokens and honors opt-in');
    state.formatting.reasoning_auto_expand = false;
}
for (const [open, close, label] of [
    ['<think >', '</think >', 'space before >'],
    ['<Think>', '</Think>', 'capitalised'],
    ['<THINK>', '</THINK>', 'uppercase'],
    ['<think foo="bar">', '</think foo="bar">', 'with attributes'],
    ['<thinking>', '</thinking>', 'thinking'],
    ['<thought>', '</thought>', 'thought'],
    ['<reasoning>', '</reasoning>', 'reasoning'],
]) {
    const finished = fmt(`${open}body text${close}Scene.`);
    const streamed = live(`${open}body text`);
    ok(hasPanel(finished), `finished ${label} produces a panel`);
    ok(!MARKER.test(finished), `finished ${label} leaks no marker`);
    ok(hasPanel(streamed), `streaming ${label} produces a panel`);
    ok(!MARKER.test(streamed), `streaming ${label} leaks no marker`);
}

/* ── 6. empty body ──────────────────────────────────────────────── */
{
    const html = fmt('<think></think>Scene.');
    ok(hasPanel(html), 'empty think block still renders a panel');
    ok(!MARKER.test(html), 'empty think block leaks no marker');
    ok(html.includes('Scene.'), 'text after an empty block survives');
}

/* ── 7. block after a paragraph ─────────────────────────────────── */
{
    const html = fmt('The hall is cold.\n\n<think>second paragraph thought</think>\nStill cold.');
    ok(hasPanel(html), 'block after a paragraph is parsed');
    ok(html.includes('The hall is cold.'), 'leading paragraph survives');
    ok(!MARKER.test(html), 'no marker leaks when the block is not first');
}

/* ── 8. reasoning auto-parse off keeps today's behaviour ────────── */
{
    state.formatting.reasoning_auto_parse = false;
    const html = fmt('<think>body</think>Scene.');
    state.formatting.reasoning_auto_parse = true;
    ok(!hasPanel(html), 'auto-parse off → no panel');
    ok(html.includes('&lt;think&gt;'), 'auto-parse off → tags stay visible as text');
}

/* ── 9. custom prefix/suffix from formatting ────────────────────── */
{
    state.formatting.reasoning = { prefix: '<reason>', suffix: '</reason>' };
    const html = fmt('<reason>plan</reason>Scene.');
    state.formatting.reasoning = { prefix: '<think>', suffix: '</think>' };
    ok(hasPanel(html), 'custom reasoning tags are parsed');
    ok(html.includes('Scene.'), 'custom tags leave the scene intact');
}

/* ── 10. finished message through renderMessageText ─────────────── */
{
    const html = app.renderMessageText('<think>plan</think>Scene.', 'Nova', { streaming: false });
    ok(hasPanel(html), 'renderMessageText parses finished replies');
    ok(!MARKER.test(html), 'renderMessageText leaks no marker');
}

/* ── 11. media inside the thought body ──────────────────────────── */
{
    const html = fmt(`<think>${IMG}\nthe hall behind it</think>A wide hall with cold light.`);
    const body = panelBodies(html)[0] || '';
    ok(/rt-msg-media/.test(body), 'image inside a thought body renders as media');
    ok(html.includes('A wide hall with cold light.'), 'scene text after a media block survives');
    ok(!MARKER.test(html), 'no marker with a media body');
}

/* ── 12. orphan / stray markers ─────────────────────────────────── */
{
    const html = fmt('Scene before.</think>Scene after.');
    ok(!/<\/think/.test(visibleText(html)), 'an orphan closing tag is dropped');
    ok(html.includes('Scene before.') && html.includes('Scene after.'), 'text around an orphan tag survives');
    ok(!hasPanel(html), 'an orphan closing tag starts no panel');
}
{
    const html = live('Scene before.</thin');
    ok(!/<thin/i.test(visibleText(html)), 'a half-typed closing tag with no opener is dropped');
    ok(html.includes('Scene before.'), 'text before a half-typed orphan survives');
}

/* ── 13. closing tag with its own spacing ───────────────────────── */
{
    const html = fmt('<think >body</think >Scene.');
    ok(hasPanel(html), 'spaced closing tag still closes the block');
    ok(!MARKER.test(html), 'spaced closing tag leaks nothing');
}

/* ── 14. stripThinkingTags agrees with the renderer ─────────────── */
{
    for (const text of ['<thinking>plan</thinking>Scene.', '<THINK a="1">plan</THINK >Scene.', '<thought>plan</thought>Scene.']) {
        const stripped = app.stripThinkingTags(text);
        ok(!MARKER.test(stripped), `stripThinkingTags removes ${text.slice(0, 12)}…`);
        ok(stripped.includes('Scene.'), `stripThinkingTags keeps the scene for ${text.slice(0, 12)}…`);
    }
    ok(app.stripThinkingTags('<think>still open') === '', 'stripThinkingTags drops an unclosed block');
}

/* ── 15. THE REAL BUG: zero-width space inside the tag ──────────── */
{
    const html = fmt(`${OPEN}I should describe the hall.${CLOSE}The hall is cold.`);
    ok(hasPanel(html), 'ZWSP opening tag yields a panel');
    ok(!MARKER.test(html), 'ZWSP tag leaves no raw marker', html);
    ok(html.includes('The hall is cold.'), 'scene text after a ZWSP block survives');
    ok(panelBodies(html)[0]?.includes('I should describe the hall.'), 'ZWSP thought body kept');

    const streamed = live(`${OPEN}captions ${IMG}\nThe hall`);
    ok(hasPanel(streamed), 'ZWSP unclosed block streams as a live panel');
    ok(!MARKER.test(streamed), 'ZWSP unclosed block leaks no marker text', streamed);
    ok(/rt-msg-media/.test(streamed), 'media inside a ZWSP block renders');

    const partial = live(`${OPEN}captions ${IMG}\nThe hall is cold.<${ZW}/think`);
    ok(hasPanel(partial), 'ZWSP + partial closing tag keeps the panel');
    ok(!MARKER.test(partial), 'ZWSP partial close leaks no marker', partial);

    const withSpace = fmt(`<${ZW} think${ZW}>plan</${ZW} think${ZW}>Scene.`);
    ok(hasPanel(withSpace), 'ZWSP with padding inside the tag still parses');
}

/* ── 16. escaped entity form ────────────────────────────────────── */
{
    const html = fmt('&lt;think&gt;plan&lt;/think&gt;Scene.');
    ok(hasPanel(html), 'escaped &lt;think&gt; is parsed as a block');
    ok(!/&lt;\/?think/i.test(html), 'no entity soup reaches the bubble');
    ok(html.includes('Scene.'), 'scene survives the entity form');

    const withInvisibles = fmt('&lt;\u200bthink&gt;plan&lt;/\u200bthink&gt;Scene.');
    ok(hasPanel(withInvisibles), 'escaped tag with invisibles is parsed too');
    ok(!/&lt;\/?think/i.test(withInvisibles), 'escaped+invisible form leaves no entity text');
}

/* ── 17. custom prefix carrying the same invisibles ─────────────── */
{
    state.formatting.reasoning = { prefix: `<${ZW}reason>`, suffix: `<${ZW}/reason>` };
    const html = fmt(`<${ZW}reason>plan</${ZW}/reason>Scene.`);
    state.formatting.reasoning = { prefix: '<think>', suffix: '</think>' };
    ok(hasPanel(html), 'ZWSP custom prefix/suffix still matches');
    ok(html.includes('Scene.'), 'custom ZWSP block leaves the scene intact');
}

/* ── 18. control: invisibles outside tags are harmless ──────────── */
{
    const html = fmt(`The hall${ZW}was quiet. She${ZW}left.`);
    ok(!hasPanel(html), 'a ZWSP in prose opens no panel');
    ok(html.includes(`The hall${ZW}was quiet.`), 'prose keeps its own characters');
    ok(html.includes(`She${ZW}left.`), 'second sentence untouched');
    ok(visibleText(html).includes(`hall${ZW}was`), 'no global stripping of invisible characters');
}
{
    const html = fmt('Team: \u{1F469}\u200d\u{1F469}\u200d\u{1F467} is here.');
    ok(html.includes('\u200d'), 'ZWJ sequences survive untouched');
    ok(!hasPanel(html), 'emoji sequence opens no panel');
}

/* ── 19. seam: an unclosed block that swallowed the scene ───────── */
{
    const thoughtParas = Array.from({ length: 12 }, (_, i) =>
        `Reasoning paragraph ${i + 1}: she is trying to decide whether the salt road is worth the risk, weighing the toll against the time it saves and the promise she made.`).join('\n\n');
    const scene = '"Then we take the road," she says, and the wardens part to let her through.\n\n*She does not look back.*';
    const reply = `${OPEN}${thoughtParas}\n\n${scene}`;

    ok(reply.length > 1500, 'seam fixture is long enough to matter', String(reply.length));
    ok(!/<\//.test(reply), 'seam fixture really has no closing tag');

    const html = fmt(reply);
    ok(hasPanel(html), 'unclosed block with a scene still shows the thought panel');
    const sceneVisible = visibleText(html);
    ok(sceneVisible.includes('Then we take the road'), 'quoted dialogue stays visible', sceneVisible.slice(0, 120));
    ok(sceneVisible.includes('does not look back'), 'action beat stays visible');
    ok(!MARKER.test(html), 'no marker leaks from the seam case');
    const firstBody = panelBodies(html)[0] || '';
    ok(firstBody.includes('Reasoning paragraph 1'), 'reasoning stays in the panel');
    ok(!firstBody.includes('Then we take the road'), 'scene is not inside the panel');
}

/* ── 20. seam variants ──────────────────────────────────────────── */
for (const [firstSceneLine, label] of [
    ['*She draws the knife.*', 'asterisk action'],
    ['— the door opens', 'dash line'],
    ['[The wardens step aside]', 'bracket beat'],
    ['Mira says, "Not today."', 'name + speech verb'],
    ['Mira turns to the window.', 'name + action'],
    ['"Not today," she says.', 'quoted dialogue'],
]) {
    const html = fmt(`${OPEN}Weighing the toll again.\n\n${firstSceneLine}\nMore scene after.`);
    ok(hasPanel(html), `seam detected for ${label}`);
    const shown = visibleText(html);
    ok(shown.includes('More scene after.'), `${label} keeps the scene that follows`, shown.slice(0, 80));
    ok(shown.includes(firstSceneLine.slice(1, 9)), `${label} keeps its own first line`, shown.slice(0, 80));
}

/* ── 21. inverse guard: pure reasoning still panels ─────────────── */
{
    const closed = fmt(`${OPEN}Only thinking here, no scene at all.${CLOSE}`);
    ok(hasPanel(closed), 'a closed block with no scene still panels');
    ok((panelBodies(closed)[0] || '').includes('Only thinking here'), 'closed reasoning stays inside the panel');

    const unclosedNoSeam = fmt(`${OPEN}Only thinking here, no scene at all.\nAnd another thought line.`);
    ok(!hasPanel(unclosedNoSeam), 'an unclosed block with no scene is not hidden');
    ok(!MARKER.test(unclosedNoSeam), 'the bare marker is dropped');
    ok(visibleText(unclosedNoSeam).includes('Only thinking here'), 'the text is readable as prose');
}

/* ── 22. streaming keeps the live panel regardless of a seam ────── */
{
    const html = live(`${OPEN}Weighing the toll.\n\n"No," she says.`);
    ok(hasPanel(html), 'streaming keeps the live panel even once a scene appears');
    ok(html.includes('Thinking'), 'the live panel is labelled as thinking');
}

/* ── 23. Muse Glimmer / Amuse-Glummer recipient channels ────────── */
{
    const raw = 'to=self*   NPC: Bella.\n    *   Goal: answer.\nassistant to=user*Bella watched the mirror.';
    const html = fmt(raw);
    ok(hasPanel(html), 'glummer to=self channel produces a reasoning panel');
    ok(!/to=self|assistant\s+to=user/.test(html), 'glummer role headers never reach the bubble');
    ok(visibleText(html).includes('Bella watched the mirror.'), 'answer after assistant to=user* is visible');
    const bubble = html.replace(/<details class="rt-think-box"[\s\S]*?<\/details>/g, '');
    ok(!visibleText(bubble).includes('NPC: Bella'), 'glummer reasoning stays out of the bubble');
    ok((panelBodies(html)[0] || '').includes('NPC: Bella'), 'glummer reasoning body kept inside the panel');
}
{
    // exact Saw artifact shape: the answer header is glued to the last thought line
    const scene = 'Bella watched Nick decide. She swallowed.';
    const raw = `to=self*   NPC: NPC line.anatomy.assistant to=user*${scene}`;
    const html = fmt(raw);
    ok(hasPanel(html), 'glummer header glued to reasoning still splits');
    ok(visibleText(html).includes(scene), 'answer survives a glued assistant to=user* header');
    const bubble = html.replace(/<details class="rt-think-box"[\s\S]*?<\/details>/g, '');
    ok(!visibleText(bubble).includes('anatomy'), 'glued reasoning stays out of the bubble');
    ok((panelBodies(html)[0] || '').includes('anatomy'), 'glued reasoning stays in the panel');
}
{
    const liveHtml = live('to=self*   NPC: Bella.\n    *   Goal: plan');
    ok(hasPanel(liveHtml), 'glummer unclosed block streams as a live panel');
    ok(liveHtml.includes('Thinking'), 'glummer live panel is labelled as thinking');
    ok(!/to=self/.test(visibleText(liveHtml)), 'glummer opening marker never leaks while streaming');
}
{
    const partial = live('to=self*   NPC: Bella.\n    *   Goal: plan the answer\nassistant to=us');
    ok(hasPanel(partial), 'glummer partial closing header streams as a live panel');
    ok(!/assistant to=u/i.test(panelBodies(partial)[0] || ''), 'partial closing header is trimmed from the live panel');
}
{
    const unclosedScene = 'to=self*   Weighing the toll again.\n\n"No," she says.\nMore scene after.';
    const html = fmt(unclosedScene);
    ok(hasPanel(html), 'unclosed glummer thought with a scene panels the thought');
    ok(visibleText(html).includes('More scene after.'), 'unclosed glummer thought keeps the scene visible');
    ok(!visibleText(html).includes('to=self'), 'unclosed glummer marker is dropped');
}
{
    const noScene = fmt('to=self*   Only thinking here, no scene at all.\nAnd another thought line.');
    ok(!hasPanel(noScene), 'unclosed glummer thought without a scene is not hidden');
    ok(!noScene.includes('to=self'), 'unclosed glummer marker is dropped without a scene');
    ok(visibleText(noScene).includes('Only thinking here'), 'unclosed glummer text stays readable as prose');
}
{
    const tokens = '<|start|>assistant to=self<|message|>Thinking about the hall.<|eom|><|start|>assistant to=user<|message|>The hall is cold.';
    const html = fmt(tokens);
    ok(hasPanel(html), 'template control-token channels produce a reasoning panel');
    ok(visibleText(html).includes('The hall is cold.'), 'template control-token answer is visible');
    ok(!/assistant to=user|to=self|<\|/.test(html), 'template control tokens never reach the bubble');
    ok((panelBodies(html)[0] || '').includes('Thinking about the hall.'), 'template reasoning stays in the panel');
}
{
    const stripped = app.stripThinkingTags('to=self*   plan.assistant to=user*Scene.');
    ok(stripped === 'Scene.', 'stripThinkingTags returns only the glummer answer', stripped);
    ok(app.stripThinkingTags('to=self*   still open') === '', 'stripThinkingTags drops an unclosed glummer thought');
}

/* ── 24. Amuse-Glummer header variants from Saw's new swipes ──── */
{
    const raw = 'to=selfBella (14, teen).\n    *   Think: answer.assistant to=user*Bella saw it in the mirror.';
    const html = fmt(raw);
    ok(hasPanel(html), 'to=self without an asterisk still opens the reasoning panel');
    ok(visibleText(html).includes('Bella saw it in the mirror.'), 'answer after the header without opening star is visible');
    ok(!html.includes('to=self'), 'to=self without star never leaks');
    ok((panelBodies(html)[0] || '').includes('Think: answer.'), 'to=self without star keeps its thought');
}
{
    const raw = 'to=self*   She weighs the toll.*assistant to=user*"Not today," she says.';
    const html = fmt(raw);
    ok(hasPanel(html), 'reasoning ending in an asterisk still shows the panel');
    ok(visibleText(html).includes('Not today') && visibleText(html).includes('she says.'), 'answer after an asterisk-ending thought is visible');
    ok((panelBodies(html)[0] || '').includes('She weighs the toll.'), 'asterisk-ending thought body is kept');
}

console.log(`\n${pass} assertions passed, ${failures.length} failed`);
if (failures.length) {
    for (const fail of failures) console.log('  FAIL:', fail);
    process.exit(1);
}
