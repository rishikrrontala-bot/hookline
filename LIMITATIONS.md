# Hookline studio

- Automatic transcription is for English speech. The first run downloads a quantized Whisper model from Hugging Face and a WebAssembly runtime. Browser storage policies control caching. A blocked network can prevent model loading.
- Use a recent desktop Chrome and an H.264/AAC MP4 for the most reliable workflow. MOV and WebM support depends on browser codecs. The studio accepts recordings up to two hours. Available memory and CPU speed may limit practical length, especially on phones.
- Names, numbers, cuts and word timing can be wrong. Review the editable captions before export. Changes to individual captions last until the next analysis. The ranking uses language signals, with no viewer retention data.
- Follow speaker estimates the active speaker from visible faces and mouth movement. It compares visible lip and jaw movement without identifying voices. Overlapping speech, short replies, microphones covering mouths and laughter can cause missed or incorrect switches. The switch list excludes camera cuts. Occlusions, dim scenes and fast cuts can cause misses. The crop can only move within the source frame. Use Manual crop to lock a position.
- Export runs in real time in a visible tab. Changing clips or leaving the preview interrupts an export. Frame timing and codec padding can vary. Chrome can produce MP4, with WebM available on some other browsers.
- The browser processes the selected file locally. The optional Claude rewrite sends selected clip text to Anthropic only on request. Closing the page clears the session.
- A transcript without a linked video produces text assets only. Plain text uses an estimated speaking rate. The CLI accepts transcripts and generates an FFmpeg script.
