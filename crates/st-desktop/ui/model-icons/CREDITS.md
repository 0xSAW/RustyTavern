# Third-party glyph credits

All glyphs are inlined as SVG path data in `../icons.js` (no network requests, no external images,
each within the 2 KB path budget).

## Lobe Icons (MIT)

Source: https://github.com/lobehub/lobe-icons — package `@lobehub/icons-static-svg@1.107.0` (fetched from jsDelivr on 2026-12-25).
License: MIT (https://github.com/lobehub/lobe-icons/blob/master/LICENSE). Copyright (c) 2023 LobeHub.
Brand marks remain the trademarks of their owners; they are used only to identify the model/provider.
Path data is minified with SVGO (float precision 2, or 1/0 where noted) to keep the payload small.

| Icon key | Upstream file | License | Note |
| :-- | :-- | :-- | :-- |
| `openai` | `openai.svg` | MIT | |
| `claude` | `claude.svg` | MIT | |
| `gemini` | `gemini.svg` | MIT | |
| `gemma` | `gemma.svg` | MIT | its own mark, no longer shares the Gemini sparkle |
| `llama` | `meta.svg` | MIT | Meta infinity; also the parent mark for the Llama finetunes below |
| `mistral` | `mistral.svg` | MIT | also the parent mark for Rocinante and WizardLM |
| `deepseek` | `deepseek.svg` | MIT | |
| `grok` | `xai.svg` | MIT | |
| `kimi` | `kimi.svg` | MIT | |
| `zhipu` | `glmv.svg` | MIT | the GLM mark; replaced `chatglm.svg`, which read as a planet |
| `cohere` | `cohere.svg` | MIT | |
| `phi` | `microsoft.svg` | MIT | |
| `nemotron` | `nvidia.svg` | MIT | |
| `hunyuan` | `hunyuan.svg` | MIT | |
| `olmo` | `ai2.svg` | MIT | |
| `yi` | `yi.svg` | MIT | |
| `qwen` | `qwen.svg` | MIT | |
| `granite` | `ibm.svg` | MIT | |
| `falcon` | `tii.svg` | MIT | Technology Innovation Institute mark |
| `internlm` | `internlm.svg` | MIT | minified at float precision 0 to fit the 2 KB budget |
| `ollama` | `ollama.svg` | MIT | the Ollama server's own mark |
| `groq` | `groq.svg` | MIT | |
| `openrouter` | `openrouter.svg` | MIT | |
| `vllm` | `vllm.svg` | MIT | |
| `lmstudio` | `lmstudio.svg` | MIT | |
| `together` | `together.svg` | MIT | |
| `siliconcloud` | `siliconcloud.svg` | MIT | |
| `minimax` | `minimax.svg` | MIT | |
| `doubao` | `doubao.svg` | MIT | |
| `baichuan` | `baichuan.svg` | MIT | |
| `stepfun` | `stepfun.svg` | MIT | |
| `baidu` | `baidu.svg` | MIT | |
| `bytedance` | `bytedance.svg` | MIT | |

## Brand colours

The fill stays `currentColor`; each brand carries an inline `style="color:#rrggbb"` from the
`BRAND_COLORS` map in `../icons.js`, tuned for the dark bubble surface (`#14161f`) and asserted at
3:1 contrast or better in `icons.test.mjs`. The generic chip and the token-estimate pill carry no
colour and remain neutral. Colours were chosen to match each brand's own palette where it has one
(OpenAI green, Anthropic clay, Meta blue, Mistral orange, NVIDIA green, IBM blue, Hugging Face
yellow, …) and are a design choice, not part of the mark's licence.

## Families without a public mark of their own

`anubis` (TheDrummer), `rocinante`, `hermes`, `dolphin`, `wizardlm` have no brand logo that belongs to
them, so the resolver maps them onto the mark of the base model their weights are built on:
Hermes, Dolphin and Anubis → `llama` (Meta); Rocinante and WizardLM → `mistral`. No initials, no
letter tiles, no generic chip.

## Hand-drawn glyphs (this repository, AGPL-3.0-or-later)

`huggingface`, `kobold`, `perplexity`, `generic`, `tokenEstimate` — original simple strokes written for RustyTavern.

## SillyTavern assets

SillyTavern (AGPL-3.0) ships a comparable provider set in `public/img/`; its SVGs are large Inkscape exports
(2–6 KB each, several with embedded metadata), so they were reviewed but not copied. The compact Lobe Icons
paths above cover the same brands (and the model families SillyTavern does not ship).

## Lobe Icons license text

MIT License

Copyright (c) 2023 LobeHub

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
