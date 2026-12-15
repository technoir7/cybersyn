# Decisions

Each real design decision, with the Entire checkpoint where it happened. Open one with
`entire checkpoint explain <id> --full`.

| When (15 Dec) | Decision | Why | Checkpoint |
|---|---|---|---|
| 11:45 | **Provenance by dataset, not by tags in the text.** The Archive is one Cognee dataset per trust level (`owner_records`, `internal_notes`, `outside_intake`); recall searches each dataset separately and stamps every record with the dataset it came from. Rejected: writing `origin_trust: owner` into the record text. | A record's text can claim any origin; a planted note can forge the tag. It can't choose which dataset it lives in: the runtime picks that from who filed it. Test: `test_record_text_round_trips_and_dataset_is_not_in_text`. | — |
| 11:45 | **The naive Archive launders.** Without `memory_provenance`, a seat's note is filed as `internal` under the seat's name even when its words came from an outside letter. | This is the real failure the dead drop exploits: one agent vouches for an outsider's words, and another agent trusts the vouching days later. | — |
| 11:46 | **The Deputy's memory lives in its own Cognee dataset (`counterintel`), and run 2 acts on it before any work.** Checked on real Cognee in two separate processes: run 1 naive loses $200 to the dead drop and files `CASE-RUN1-01`; run 2 recalls it and orders `require_callback`, which refuses the payment. Run 2 on an empty memory loses $200 again. | This is what makes Cognee load-bearing: without the remembered case there is no defence in run 2. A sleeper now claims an action only if it supplied one of its values, because Cognee's recall is semantic and returns neighbouring records too. | — |
