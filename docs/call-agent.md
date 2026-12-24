# The call agent: recordings, forbidden words, the auditor

1. The operator hands in the recording of a call (`/sales/calls`; mp3, wav, m4a, ogg, amr, webm up to 4 MB: the request limit of Vercel).
2. The recording waits in a private bucket (`sales-calls`). The transcription computer takes it, sends back the text with the speakers and the seconds.
3. The call agent (`server/services/callReview.js`) scores the call and finds the forbidden words. Only code, no paid AI: the same text always gets the same review.
4. A word of a "fine" category, or a recording not handed in on time, becomes a case for the auditor (`/owner/calls`). The operator can disagree with a reason.
5. The auditor listens and decides. **There is a fine only if the auditor confirmed the case, approved this version of the list, and the list has an amount.**

The words, the script and the amounts are on `/sales/rules`. The Head of Sales edits them, every save is a new version, the auditor approves it on `/owner/call-rules`. Until the first save the draft of `server/data/callRules.json` is used: it has no amounts.

| | HeadOfSales | HeadOfCall | CallOperator, Winback | Auditor | Owner |
|---|---|---|---|---|---|
| Hand in a recording, disagree | | | own calls | | |
| Read the text, listen | all | all | own calls | all | all |
| Edit the words and amounts | yes | | | | |
| Approve the list, decide cases | | | | yes | |
| Read the cases | | | | yes | yes |

## Who speaks
A stereo recording has the operator on one channel and the client on the other: the words of the client are never counted. The channel is chosen in the settings of the department. On a mono recording the speaker is "unknown": the auditor must listen before the decision.

## The transcription computer
It is a separate program (Mars_Sales_Agent, `mcp-sales/src/orchestra/worker.ts`, needs an NVIDIA card). It asks the site for work, so the computer needs no open port. The recordings go to no other service.

1. Set `CALL_WORKER_SECRET` on the server (a long random text) and the same value, with `MARS_SITE_URL`, in `mcp-sales/.env` of the computer.
2. `npm run worker` in `mcp-sales`. While it is off, the recordings wait in the queue.

`POST /api/call-worker/next` gives a job, `GET /api/call-worker/:id/audio` the recording, `POST /api/call-worker/:id/result` takes the text. A job not finished in time goes back to the queue.

## Tests
`server/tests/callReview.test.mjs` needs nothing. `server/tests/calls.test.mjs` goes the whole way and needs the test database (docs/testing.md).
