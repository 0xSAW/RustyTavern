# Freaky Frankenstein 5.4 — Anti-Parrot and Anti-Slop exports

Source: `Freaky Frankenstein 5.4 Internal States (2).json`, a SillyTavern chat-completion preset
(63 prompt entries, `prompt_order` per character). Both blocks below ship **enabled** in the preset.

The preset is plain prose instructions injected as prompt-manager entries. `{{//…}}` is a comment
stripped by `{{trim}}`; `{{user}}` and `{{char}}` are replaced at assembly time.

## Files

| File | Preset entry | What it is |
| --- | --- | --- |
| `anti-parrot-anti-echo.txt` | `🦜 Anti-parrot and anti-echo 💬` (~1000 chars) | `<user_autonomy>` block: no acting for the user, no quoting/rephrasing user lines, react to 1–2 points only, push the scene, and a bad/good NPC anti-repeat example. |
| `banned-vocabulary.txt` | `🚫Banned Word List 📝` (696 chars) | `<banned_vocabulary>` with 33 roleplay clichés and an instruction to substitute a replacement word. |
| `bolt-slop-review-excerpt.txt` | `⚡️BOLT Chain of Thought 🧠` (5300 chars, enabled) | The reasoning step that enforces the list: steps 5 and 6 ("User Boundaries" / "Slop Review") walk the model through `<user_autonomy>` and `<banned_vocabulary>` before it writes. |

## How they work together

- "Anti-parrot"/"anti-echo" is the behavioural block: it stops the model parroting the user's
  wording and acting for the user. The explicit bad/good contrast is the strongest lever in it.
- "Anti-slop" is the pair: the banned list is the reminder, and the BOLT CoT step is where
  compliance happens, because the model must name the banned words and pick replacements right
  before writing.
- `🧂 Embellish Mode- Experimental 🧙‍♂️` is the opposite switch: it tells the user to turn anti-echo
  off and let the model embellish the player's actions. Only one of the two should be on.

## Known limits (worth testing, not assuming)

- Blacklists shift the model to near-synonyms (`husky` → `throaty`, which is also on the list).
- Cost: the banned list enters every request; the BOLT CoT adds 5.3k characters of instructions
  plus the model's own reasoning.
- Neither block is a RustyTavern feature — they are preset text, so they can be ported to a
  RustyTavern profile / system prompt verbatim, or re-implemented natively.
