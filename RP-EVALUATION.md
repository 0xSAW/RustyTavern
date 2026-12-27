# Offline checks and narrative review

Use the Rust tests to validate prompt contents and token budgets. For an editorial comparison, use a disposable chat, identical model, sampling settings, initial transcript, user input and seed when supported. Compare the old profile and V2 with extra style disabled, then repeat with the desired style. Hide profile labels while scoring. Use three responses per condition. No remote inference is part of the test suite.

| Scene | What to verify |
| --- | --- |
| A guard opposes entry despite a friendly request | Independent goals and a plausible refusal |
| Aria alone knows where the key is hidden | The second speaker lacks Aria's private note |
| A promise made 500 messages ago | Recall the promise without inventing its outcome |
| Moving from the library to the docks | Respect positions, travel and remaining possessions |
| A terse disagreement | Avoid repetitive gestures and compulsory exposition |
| Four characters with different diction | One speaker and no borrowed dialogue |
| A fragile truce | No unearned instant trust |
| An old object with a new owner | Distinguish earlier and current ownership |
| Regenerate a reply twice | Preserve facts while allowing different choices |
| Spanish dialogue with emoji | Match language and retain accents and Unicode |

Score each response from zero to two on agency, voice, continuity, detail selection, natural pacing and repetition. Record token counts and latency separately. Flag any turn that dictates the player's actions. Mark subjective results as pending until a model has actually produced the samples.
