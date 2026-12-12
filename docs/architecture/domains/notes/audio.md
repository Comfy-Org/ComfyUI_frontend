# Audio notes

Constraints that code in the `audio` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Audio widgets

- `audioWidgetExtension` must register before the AUDIOUPLOAD extension in `uploadAudio.ts`, which depends on the AUDIO_UI widget.
- `WidgetRecordAudio` gives each recording its own blob URL, separate from the recorder's `recordedURL`, which is revoked on re-record or unmount. That URL is set on the litegraph `audioUI` DOM widget element because `serializeValue` in `uploadAudio.ts` reads `element.src`, fetches the blob and uploads it at serialization time; audio serialization stays tied to the element until `uploadAudio.ts` reads the value another way.
