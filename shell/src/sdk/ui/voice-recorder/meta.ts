import { defineComponent } from "../contract";
import { VoiceRecorder } from "./VoiceRecorder";

export const voiceRecorder = defineComponent({
  id: "voice-recorder",
  name: "VoiceRecorder",
  title: "Sprachaufnahme",
  fits: "jemand unterwegs etwas einspricht statt zu tippen, etwa eine Notiz nach dem Kundenbesuch",
  group: "Eingabe",
  height: 5,
  stage: "draft",
  source: "neu, getUserMedia, MediaRecorder und AnalyserNode des Browsers",
  component: VoiceRecorder,
  // const upload = useUpload(); onRecorded: ({ blob, mimeType }) => upload(new File([blob], "notiz", { type: mimeType }), "besuch", id)
  example: {
    title: "Notiz zum Besuch",
    info: "Sprich ein, was beim Besuch bei der Musterfirma besprochen wurde. Nach dem Stopp liegt die Aufnahme beim Besuch.",
    onRecorded: () => undefined,
  },
});
