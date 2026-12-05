# Support and feedback notes

Constraints that code in the `support-feedback` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Feedback Typeform tags

- Distribution and entry-point tags travel as Typeform hidden fields so responses can be segmented: the embedded feedback dialog passes them in `data-tf-hidden` (`buildFeedbackHiddenFields`), and the standalone feedback link puts them in the URL fragment (`buildFeedbackTypeformUrl`).
