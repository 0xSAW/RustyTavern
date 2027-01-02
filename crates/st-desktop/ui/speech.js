export const apiVoices = ['alloy','ash','ballad','coral','echo','fable','nova','onyx','sage','shimmer'];

export function voiceFor(prefs, mode = prefs.tts_provider) {
    const legacy = prefs.tts_voice || '';
    if (mode === 'api') {
        const voice = prefs.tts_api_voice || legacy;
        return apiVoices.includes(voice) ? voice : 'alloy';
    }
    return prefs.tts_system_voice || (apiVoices.includes(legacy) ? '' : legacy);
}

export function selectVoice(prefs, voice) {
    prefs.tts_voice = voice;
    prefs[prefs.tts_provider === 'api' ? 'tts_api_voice' : 'tts_system_voice'] = voice;
}

export function selectEngine(prefs, mode) {
    selectVoice(prefs, voiceFor(prefs));
    prefs.tts_provider = mode;
    selectVoice(prefs, voiceFor(prefs));
}

// Each play owns its callbacks, including pending API requests and delayed
// browser speech. Cancelling invalidates them before calling the audio engine.
export function createSpeechPlayer({ invoke, setActive, report, host = window }) {
    let current;
    function stop() {
        const previous = current;
        current = null;
        previous?.cancel?.();
        setActive(false);
    }
    async function play(text, prefs, {restart, msgIndex, source}) {
        const toggle = current && !restart && current.msgIndex === msgIndex && current.source === source;
        if (current) stop();
        if (toggle) return;
        const job = current = {msgIndex, source};
        setActive(true, msgIndex, source);
        const rate = Math.max(.5, Math.min(2, Number(prefs.tts_rate ?? 1)));
        const voice = voiceFor(prefs, 'browser');
        const finish = () => {
            if (current !== job) return;
            current = null;
            setActive(false);
        };
        const native = async () => {
            if (current !== job || job.native) return;
            job.native = true;
            job.cancel = () => invoke('stop_system_tts').catch(() => {});
            try {
                if (host.rtBrowserClient) throw Error('No speech voice is available in this browser.');
                await invoke('speak_system_tts', {text, voice:voice || null, rate});
            } catch (error) {
                if (current === job) report('TTS error: ' + error);
            } finally {
                finish();
            }
        };
        const system = () => {
            if (current !== job || job.system) return;
            job.system = true;
            const synth = host.speechSynthesis;
            if (!synth || !host.SpeechSynthesisUtterance) return native();
            try {
                const voices = synth.getVoices();
                const wanted = voice.toLowerCase();
                const match = wanted && (voices.find(v => v.name.toLowerCase() === wanted)
                    || voices.find(v => v.name.toLowerCase().includes(wanted)));
                // WebKit can speak its default voice before getVoices() populates.
                if (!match && (wanted || !voices.length) && !host.rtBrowserClient &&
                    /Win/.test(host.navigator?.platform)) return native();
                const utter = new host.SpeechSynthesisUtterance(text);
                utter.rate = rate;
                if (match) utter.voice = match;
                job.cancel = () => {
                    utter.onend = utter.onerror = null;
                    synth.cancel();
                };
                utter.onend = () => { if (!job.native) finish(); };
                utter.onerror = native;
                synth.resume();
                synth.speak(utter);
            } catch {
                return native();
            }
        };
        if (prefs.tts_provider !== 'api') return system();
        const fallback = () => {
            if (current !== job || job.system) return;
            job.cancel?.();
            report('API speech unavailable. Trying the system voice.');
            system();
        };
        try {
            const url = await invoke('synthesize_chat_tts', {
                text, voice:voiceFor(prefs, 'api'), ttsEndpoint:prefs.tts_endpoint || null,
            });
            if (current !== job) return;
            const audio = new host.Audio(url);
            audio.playbackRate = rate;
            job.cancel = () => {
                audio.onended = audio.onerror = null;
                audio.pause();
            };
            audio.onended = finish;
            audio.onerror = fallback;
            await audio.play();
        } catch {
            fallback();
        }
    }
    return { play, stop };
}
