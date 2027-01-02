use super::SystemTtsVoice;
use windows::{
    Win32::{
        Foundation::ERROR_CANCELLED,
        Globalization::LCIDToLocaleName,
        Media::Speech::*,
        System::Com::*,
        UI::Shell::{Common::COMDLG_FILTERSPEC, *},
    },
    core::{BSTR, HSTRING, Result, w},
};

// All COM objects stay on their creating worker thread.
struct Apartment;
impl Apartment {
    fn init(mode: COINIT) -> Result<Self> {
        unsafe { CoInitializeEx(None, mode).ok()? };
        Ok(Self)
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

pub fn dialog(profile: Option<&str>) -> Result<Option<String>> {
    let _com = Apartment::init(COINIT_APARTMENTTHREADED)?;
    unsafe {
        let class = if profile.is_some() {
            FileSaveDialog
        } else {
            FileOpenDialog
        };
        let dialog: IFileDialog = CoCreateInstance(&class, None, CLSCTX_INPROC_SERVER)?;
        let options = dialog.GetOptions()? | FOS_FORCEFILESYSTEM;
        if let Some(name) = profile {
            dialog.SetOptions(options | FOS_OVERWRITEPROMPT)?;
            dialog.SetTitle(w!("Export RustyTavern Profile Bundle"))?;
            dialog.SetFileName(&HSTRING::from(name))?;
            dialog.SetDefaultExtension(w!("json"))?;
            dialog.SetFileTypes(&[
                COMDLG_FILTERSPEC {
                    pszName: w!("RustyTavern Profile"),
                    pszSpec: w!("*.rtprofile.json;*.json"),
                },
                COMDLG_FILTERSPEC {
                    pszName: w!("All files"),
                    pszSpec: w!("*.*"),
                },
            ])?;
        } else {
            dialog.SetOptions(options | FOS_PICKFOLDERS | FOS_PATHMUSTEXIST)?;
            dialog.SetTitle(w!("Select your SillyTavern installation or data folder"))?;
        }
        if let Err(error) = dialog.Show(None) {
            if error.code() == ERROR_CANCELLED.to_hresult() {
                return Ok(None);
            }
            return Err(error);
        }
        let path = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
        let result = path.to_string();
        CoTaskMemFree(Some(path.0.cast()));
        Ok(Some(result?))
    }
}

fn culture(language: &str) -> String {
    let Some(id) = language
        .split(';')
        .next()
        .and_then(|s| u32::from_str_radix(s, 16).ok())
    else {
        return String::new();
    };
    let mut buffer = [0u16; 85];
    let n = unsafe { LCIDToLocaleName(id, Some(&mut buffer), 0) };
    String::from_utf16_lossy(&buffer[..(n as usize).saturating_sub(1)])
}

pub fn voices() -> Result<Vec<SystemTtsVoice>> {
    let _com = Apartment::init(COINIT_MULTITHREADED)?;
    unsafe {
        let speaker: ISpeechVoice = CoCreateInstance(&SpVoice, None, CLSCTX_INPROC_SERVER)?;
        let tokens = speaker.GetVoices(&BSTR::new(), &BSTR::new())?;
        let mut voices = Vec::new();
        for i in 0..tokens.Count()? {
            let token = tokens.Item(i)?;
            let attr = |key: &str| {
                token
                    .GetAttribute(&BSTR::from(key))
                    .unwrap_or_default()
                    .to_string()
            };
            voices.push(SystemTtsVoice {
                name: token.GetDescription(0)?.to_string(),
                culture: culture(&attr("Language")),
                gender: attr("Gender"),
            });
        }
        Ok(voices)
    }
}

pub fn speak(text: &str, voice: Option<&str>, rate: f32, active: impl Fn() -> bool) -> Result<()> {
    let _com = Apartment::init(COINIT_MULTITHREADED)?;
    unsafe {
        let speaker: ISpeechVoice = CoCreateInstance(&SpVoice, None, CLSCTX_INPROC_SERVER)?;
        if let Some(name) = voice.map(str::trim).filter(|s| !s.is_empty()) {
            let tokens = speaker.GetVoices(&BSTR::new(), &BSTR::new())?;
            for i in 0..tokens.Count()? {
                let token = tokens.Item(i)?;
                if token
                    .GetDescription(0)?
                    .to_string()
                    .eq_ignore_ascii_case(name)
                {
                    speaker.putref_Voice(&token)?;
                    break;
                }
            }
        }
        speaker.SetRate(((rate.clamp(0.5, 2.0) - 1.0) * 6.0).round() as i32)?;
        if active() {
            speaker.Speak(
                &BSTR::from(text),
                SpeechVoiceSpeakFlags(SVSFlagsAsync.0 | SVSFIsNotXML.0),
            )?;
            while !speaker.WaitUntilDone(50)?.as_bool() {
                if !active() {
                    speaker.Speak(&BSTR::new(), SVSFPurgeBeforeSpeak)?;
                    break;
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn voice_language_uses_first_hex_locale() {
        assert_eq!(super::culture("409;809"), "en-US");
        assert_eq!(super::culture(""), "");
    }
}
