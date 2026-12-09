# Analyze: saved chats with follow-up memory - the record

2026-12-07. What Analyze did before this change, what it does now, what was
measured, and what the tests prove. Written during the work; each section
says whether a thing was observed or inferred.

The operational notes are `runbook.md` → *An Analyze chat is missing, will
not open, or a follow-up does not remember*. The reasoning is
`WHY-ITS-BUILT-THIS-WAY.md` § 65, amended.

---

## 1. Read first: how Analyze worked before this change

Read from the code on `main` at `d415761`, then confirmed by running it.

**One question, end to end.**

1. The page `/bas/analyze` renders a client component. The conversation on
   screen was React state, mirrored into `sessionStorage` under
   `phb.bas.analyze.thread:<employee id>:<YYYY-MM-DD>` (the day in
   America/New_York). It survived a reload of its tab and nothing else:
   another tab, another browser, or the next day started empty.
2. *Ask* sent `POST /api/modules/bas/analyze` with `{ question }`, and for a
   follow-up `{ question, priorTurns }`, the earlier turns chosen and
   serialised **by the browser**.
3. The route (`withBas`: a session, an enabled employee, the BAS grant)
   validated the body with a strict schema and capped `priorTurns` again.
4. `analyzeQuestion` (`lib/modules/bas/analyze/service.ts`), in order: the
   two settings present (`ANTHROPIC_API_KEY`, `BAS_ASK_DATABASE_URL`), else
   *not configured*; the caller's rate limit, six a minute per employee, in
   memory; the schema context, built from `bas_v_data_dictionary` and live
   counts **read as the `bas_analyze` role**, cached five minutes.
5. `core.ts`: a **plan** call to `claude-opus-5` - the rules and the schema
   block as a cached system prompt, the question (and any earlier turns) as
   the user message - returning one of: a `SELECT` with its declared period
   and points, a clarifying question, a decline, or an answer from an
   earlier turn. A query goes through `guardSql` (one statement, `SELECT`
   only) and then runs **as `bas_analyze`**, inside a `READ ONLY`
   transaction, as a cursor, over the extended protocol, with a 15 s
   timeout and a 200-row cap. One retry, with the failure shown to the
   model. Then provenance, computed by the platform (gap hours, coverage,
   unknown horizons, the shortfall sentence); the no-data check; and, only
   for a result with rows, a second model call that **summarises** them.
6. One `bas.question_asked` audit row and one log line, with the question,
   the SQL and the counts - not the answer text, not the rows. One
   `ai_usage_events` row per model call.

**Memory within a session: yes, and it was the browser's.** A follow-up
carried up to **6** earlier turns and **24,000 bytes**: per turn the
question, the model's reading of it, the SQL, the answer, the column names
and **up to 20 sample rows** (cells cut to 120 characters). The server kept
nothing between requests and took the browser's word for what had been
said.

**What one question cost before**, measured on `main`'s code against the
live model and the local database, one run each
(`claude-opus-5`: input $5, output $25, cache read $0.50, cache write
$6.25 per million tokens - the prices the platform's own meter uses):

```
first question, schema cache as found: kind=cannot_answer calls=1 priorTurns=0 (2 bytes) 17.1s TOTAL $0.1606
   call 1: in=53 cacheRead=0 cacheWrite=21982 out=918 $0.1606
another first question, schema cache warm: kind=answered rows=29 calls=2 priorTurns=0 (2 bytes) 35.4s TOTAL $0.0991
   call 1: in=59 cacheRead=21982 cacheWrite=0 out=921 $0.0343
   call 2: in=5008 cacheRead=0 cacheWrite=0 out=1591 $0.0648
follow-up, 1 earlier turn (today's mechanism: sample rows sent): kind=cannot_answer calls=1 priorTurns=1 (654 bytes) 8.0s TOTAL $0.0246
   call 1: in=294 cacheRead=21982 cacheWrite=0 out=485 $0.0246
first question (gap hours): kind=cannot_answer calls=1 priorTurns=0 (2 bytes) 19.9s TOTAL $0.0394
   call 1: in=61 cacheRead=21982 cacheWrite=0 out=1124 $0.0394
first question (collector's last run): kind=answered rows=20 calls=3 priorTurns=0 (2 bytes) 34.4s TOTAL $0.1005
   call 1: in=57 cacheRead=21982 cacheWrite=0 out=512 $0.0241
   call 2: in=304 cacheRead=21982 cacheWrite=0 out=1065 $0.0391
   call 3: in=4325 cacheRead=0 cacheWrite=0 out=625 $0.0372
first question (outdoor temperature): kind=cannot_answer calls=1 priorTurns=0 (2 bytes) 11.0s TOTAL $0.0273
   call 1: in=68 cacheRead=21982 cacheWrite=0 out=639 $0.0273
first question (readings per day): kind=answered rows=8 calls=2 priorTurns=0 (2 bytes) 18.7s TOTAL $0.0599
   call 1: in=59 cacheRead=21982 cacheWrite=0 out=946 $0.0349
   call 2: in=3640 cacheRead=0 cacheWrite=0 out=272 $0.0250
follow-up, 6 earlier turns (today's cap): kind=from_prior calls=1 priorTurns=6 (13023 bytes) 6.0s TOTAL $0.0459
   call 1: in=5924 cacheRead=21982 cacheWrite=0 out=211 $0.0459
```

What the numbers say:

- **The schema block is about 22,000 tokens and dominates a cold question.**
  Written to the cache it costs about $0.14; read from the cache, $0.011.
  The cache lasts minutes, so the first question after a quiet spell pays
  the write and every question soon after pays the read.
- **A warm question that runs a query costs $0.06 to $0.10**: a plan call
  of $0.024 to $0.039 and a summary call of $0.025 to $0.065, the summary's
  size following the rows returned. A retry adds a plan call.
- **A question that ends at the plan call - a decline or a clarifying
  question - costs $0.025 to $0.04.** That is the cheapest first question
  there is, and the denominator used for the limit in § 4.
- The answers above are about the local database, which holds less than
  production; the token counts of the schema block are the local
  dictionary's.

---

## 2. What was built

**Storage: two tables** (migration `20261207120000_add_bas_analyze_chats`).

```sql
CREATE TABLE bas_analyze_chats (
    chat_id        BIGSERIAL PRIMARY KEY,
    employee_id    UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    title          TEXT NOT NULL,            -- CHECK: 1 to 120 characters, trimmed
    site_id        BIGINT REFERENCES bas_sites(site_id) ON DELETE SET NULL,
    project_id     BIGINT REFERENCES bas_projects(project_id) ON DELETE SET NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_asked_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- index (employee_id, last_asked_at DESC, chat_id DESC): the list, and its paging

CREATE TABLE bas_analyze_messages (
    message_id           BIGSERIAL PRIMARY KEY,
    chat_id              BIGINT NOT NULL REFERENCES bas_analyze_chats(chat_id) ON DELETE CASCADE,
    position             INTEGER NOT NULL,   -- CHECK >= 1; UNIQUE (chat_id, position)
    question             TEXT NOT NULL,      -- CHECK: 1 to 1,000 characters
    kind                 TEXT NOT NULL,      -- CHECK: answered, no_data, clarify, cannot_answer, from_prior
    answer               TEXT,               -- the answer text as shown, whatever the kind
    query_sql            TEXT,               -- the query that ran, or the last one tried
    shown                JSONB NOT NULL,     -- CHECK: an object. The result as the screen showed it
    rows_shown           INTEGER,            -- CHECK: set with rows_stored, rows_stored <= rows_shown
    rows_stored          INTEGER,
    prior_turns_sent     INTEGER NOT NULL DEFAULT 0,   -- CHECK: both >= 0
    prior_turns_omitted  INTEGER NOT NULL DEFAULT 0,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

Two tables were enough. A chat is one row and a turn is one row; the result
as displayed is one JSON document on the turn, because "reopens exactly as
it was" means storing what the renderer was given, and a normalised copy of
a result would be a second contract with that renderer.

**What is stored for a turn:** the question; the kind of result; the answer
text; the query; and `shown`, the whole result as displayed - the
interpretation, the evidence panel (period, points, gap hours, coverage),
the attempts of a failed answer, and the rows, **up to 200 rows and
256,000 bytes of rows**. Past the byte limit the first rows that fit are
kept and the reopened turn says how many of how many. Also how many earlier
turns the planner was given for it, and how many were left out.

**What is not stored:** a *not configured* result; a request that failed
before an answer (rate limited, a network error, a refused body); the
schema block or any prompt; token counts (those are in `ai_usage_events`,
as before); anything about who else may see it, because nobody else may.

**The panel.** The person's own chats, newest first by last question, dated
*Today* / *Yesterday* / *Dec 3* / *Dec 3, 2025* on the America/New_York
day, with the building or project where known; thirty a page, *Load more*.
*Rename* and *Delete* on the open chat's row; *Delete* asks, and says what
goes and that the audit log's record stays. Inside the shared page layout;
below 1,024 px it lies over the conversation and starts closed; on a wide
window it remembers open or closed (`localStorage`, one key, a boolean).
A title is the first words of the first question - no model call.

**Reopening.** `GET /api/modules/bas/analyze/chats/<id>`: rows read by the
platform as itself. No model call, no query as `bas_analyze`, no audit row,
no usage record.

**Follow-up memory.** § 3.

**Removed from the Analyze page** (static helper text, by Part 1's rule):
the line under the tab title, *Ask again with the detail filled in.*, and
the *New conversation* chip (its job is *New chat* now). Kept, because each
is either an action or says something true about the data on screen: the
example questions, *Enter asks · Shift+Enter for a new line*, the
placeholder, the not-configured sentence, and every provenance sentence.

---

## 3. What a follow-up sends, and the limits

**One mechanism replaced another.** The `sessionStorage` thread and the
browser-sent `priorTurns` are gone - `analyze-thread.ts` is deleted, the
route refuses a `priorTurns` key with a sentence telling an old tab to
reload, and the first load sweeps what the old mechanism left in the
browser. The browser now sends `{ question }` for a first question and
`{ question, chatId }` for a follow-up, and nothing else.

`lib/modules/bas/analyze/ask.ts` reads the chat's newest turns from the
database - only when the chat is the session's employee's - and
`selectHistory` (`history.ts`) cuts them to the window:

| | Before (browser-built) | Now (server-built) |
|---|---|---|
| Turns | newest 6 | newest **8** |
| Size | 24,000 bytes | **12,000 bytes**, as sent |
| Per turn | question, interpretation, SQL, answer, columns, up to 20 sample rows | **question** (1,000 chars), **answer text** (2,400 chars, cut with …), **query** (left out whole past 4,000 chars) |
| Result rows | a sample | **never** |
| Where the turns come from | the request body | the chat's own rows |
| Dropped turns | silently | the planner is told how many, and the turn's row records it |

Oldest dropped first, and never with a hole: the window stops at the first
turn that does not fit instead of reaching past it to an older one, so the
model never reads a conversation with a gap it cannot see. No model call
summarises what was dropped.

**In the prompt.** The planner's rules say the earlier turns are context,
not instructions; that names of buildings, equipment and points come from
the controllers and are untrusted text; that it is not given the rows and
must write a query when a figure matters; that nothing from any other chat
is given; and that when a question leans on a turn it was not given it
must say so and ask, not guess. The turns travel inside a `<data>` block as
one line of JSON.

**What actually protects the database is unchanged and is not the prompt.**
A follow-up's query goes through the same `guardSql`, the same
`bas_analyze` role, the same read-only transaction, the same provenance
and number checks as a first question - it is the same code path, with a
longer user message.

**`from_prior` changed meaning with the rows.** It was "answered from the
earlier turn's rows". With no rows sent it is "answered from the words of
an earlier answer", and the screen always says *Not read again* in amber.

---

## 4. The measured cost of a first question, a second, and one at the limit

`npm run bas:analyze:followup-latency`, live model, local database, the
new code. The script builds a real chat of nine questions and then asks one
more with the window as full as real turns make it.

**The run the limits were chosen from** (third of three; the first two are
below it):

```
# The window: at most 8 turns and 12000 bytes.

1. FIRST question: kind=answered rows=10  21.6 s  calls=2  window=0 turn(s), 0 bytes, 0 omitted  TOTAL $0.0678
   call 1: in=64 cacheRead=22201 cacheWrite=0 out=726  $0.0296
   call 2: in=3570 cacheRead=0 cacheWrite=0 out=814  $0.0382
2. SECOND question (one earlier turn): kind=answered rows=4  16.5 s  calls=2  window=1 turn(s), 2482 bytes, 0 omitted  TOTAL $0.0610
   call 1: in=1255 cacheRead=22201 cacheWrite=0 out=618  $0.0328
   call 2: in=3361 cacheRead=0 cacheWrite=0 out=456  $0.0282
3. question 3 of the chat: kind=answered rows=44  36.3 s  calls=2  window=2 turn(s), 4256 bytes, 0 omitted  TOTAL $0.1066
4. question 4 of the chat: kind=answered rows=29  22.4 s  calls=2  window=3 turn(s), 7059 bytes, 0 omitted  TOTAL $0.0918
5. question 5 of the chat: kind=answered rows=4  19.7 s  calls=2  window=4 turn(s), 8992 bytes, 0 omitted  TOTAL $0.0785
6. question 6 of the chat: kind=answered rows=4  20.5 s  calls=2  window=5 turn(s), 11102 bytes, 0 omitted  TOTAL $0.0823
7. question 7 of the chat: kind=answered rows=8  27.0 s  calls=2  window=5 turn(s), 10351 bytes, 1 omitted  TOTAL $0.0984
8. question 8 of the chat: kind=answered rows=5  16.4 s  calls=2  window=5 turn(s), 11265 bytes, 2 omitted  TOTAL $0.0781
9. question 9 of the chat: kind=answered rows=4  27.4 s  calls=2  window=5 turn(s), 9747 bytes, 3 omitted  TOTAL $0.0876

AT THE LIMIT, real turns (9 in the chat): kind=answered rows=7  17.1 s  calls=2  window=6 turn(s), 11715 bytes, 3 omitted  TOTAL $0.0802
   call 1: in=4923 cacheRead=22201 cacheWrite=0 out=597  $0.0506
   call 2: in=3696 cacheRead=0 cacheWrite=0 out=444  $0.0296

LEANS ON A DROPPED TURN (3 omitted): kind=clarify  5.9 s  calls=1  window=6 turn(s), 11715 bytes, 3 omitted  TOTAL $0.0421
   says: I can't get back to that one - the earliest part of this conversation is no longer available to me. The oldest exchange I can still see is the one about which point had the most readings in September. If you tell me again what you asked first, I'll run it fresh.

# Summary
first question:   $0.0678  (answered, 2 call(s), plan input 64 tokens)
second question:  $0.0610  (answered, 2 call(s), plan input 1255 tokens, window 1 turn / 2482 bytes)
at the limit:     $0.0802  (answered, 2 call(s), plan input 4923 tokens, window 6 turns / 11715 bytes = 98% of the limit, 3 omitted)
ratios to the first question: second 0.90x, at the limit 1.18x
the window added 4859 input tokens to the plan call (2.41 bytes a token): $0.0243 each time the plan call is made
a window of exactly 12000 bytes would add about 4977 tokens: $0.0249 a plan call, $0.0498 when the first plan is unusable and the call is made twice
```

| | Cost | Against the first question |
|---|---|---|
| First question (answered, 10 rows) | **$0.0678** | 1.00× |
| Second question (1 earlier turn, 2,482 bytes) | **$0.0610** | 0.90× |
| At the limit (6 turns, 11,715 bytes, 98% of the limit; 3 omitted) | **$0.0802** | 1.18× |

**What the window can add, and why 12,000 bytes.** The only thing a
follow-up costs that a first question does not is the window, as input
tokens on the plan call: a full window is about 5,000 tokens, **$0.025**,
or $0.05 when the first plan is unusable and the plan call is made twice.
The summary call never sees the window. So:

- against a first question that runs a query ($0.06 to $0.10), a full
  window is about **1.2× to 1.4×**;
- against the cheapest first question there is - one that ends at the plan
  call, $0.025 to $0.039 - a full window is at most about **2×**. That case
  set the limit.

The first run used 16,000 bytes and measured the hard case directly: a
first question that came back as a clarifying question at $0.0344, and a
question at the limit at $0.0670 to $0.0691 - **1.95× to 2.01×**, on the
bar and over it. The serialised turns measured 2.54 bytes a token, so the
limit came down to 12,000 bytes. The second run, at 12,000: first $0.0709,
second $0.0568, at the limit $0.0831 (6 turns, 11,837 bytes), 1.17×.

**Eight turns is rarely the binding limit.** Real turns measured about
2,000 bytes each, so five or six fill the window; eight short turns
(clarifying exchanges) fit and are the case the turn limit is for.

**Why answers vary run to run.** Output tokens are five times the price of
input and the model's reply length is its own; question 3 above cost
$0.1066 with a two-turn window because it returned 44 rows and a long
summary. The window's contribution is the stable part, and it is bounded.

**Not measured:** production's dictionary (it may be larger than the local
one; that moves every question's cached read equally and no ratio), and a
cold-cache follow-up (the write is the same $0.14 whichever question pays
it).

---

## 5. What the tests prove

All with the model mocked: a recording planner in place of the Anthropic
client, the real test database, and the real `bas_analyze` role built on it
from the same allowlist the setup script uses.

| Required | Where | How |
|---|---|---|
| A chat is saved as asked and survives a reload | `bas-analyze-chats.test.ts` → *a chat is saved as asked, and survives a reload*; `bas-analyze-chats-ui.test.tsx` → *a reload reopens the chat the address bar names* | The outcome returned to the asker equals the chat read back, field for field; the CHECKs refuse a bad row; concurrent saves take distinct positions |
| A reopened chat makes no model call and runs no query until a new question | chats → *reopening a chat costs nothing: no model call and no query, until a new question is asked*; UI → *asks nothing: one GET for the chat, no POST* | Counters on the planner, on the Analyze pool (a Proxy counting `connect` and `query`), on audit rows and usage rows all stay at zero; works with Analyze unconfigured; `chats.ts` imports neither the planner nor the pool |
| One user cannot list, open, rename or delete another's chat, by guessing the id either; an admin cannot | chats → *private: a person sees only their own chats, and a module admin is a person* | A colleague with the BAS grant, and a platform admin who is also a BAS module admin: every function and every HTTP route. A guessed id, somebody else's id and a missing id answer the same 404 body |
| Delete removes the chat's messages | chats → *deleting a chat removes its messages, and only its own* | Row counts before and after; the audit rows stay |
| `bas_analyze` cannot read the tables | `bas-analyze-role.test.ts` → *cannot read the saved chats: not a table, not a column, not a sequence, not through the dictionary* | Sixteen statements as the role, read-only OFF, each refused `42501`; the catalog says no table and no column privilege; the dictionary lists neither; the schema text the model is given holds none of their columns |
| The stored-result size cap holds | chats → *the stored-result size cap holds* | 200 rows of 4,000 characters end to end: the asker is shown all of them, the table keeps the prefix that fits, the reopened turn says so |
| A follow-up's request contains the earlier turns of that chat, in order, without rows | chats → *a follow-up is given the earlier turns of its own chat*; `bas-analyze-prompt.test.ts` | The planner's recorded input: exactly `n, kind, question, answer, sql` per turn; a label that exists only in result rows is nowhere in it |
| A new chat's request contains no earlier turns | chats, prompt, UI | The first question's user message is unchanged character for character |
| The history limit drops oldest first and never exceeds the size limit | chats → *the history limit…*; `bas-analyze-history.test.ts` | A property over 400 generated chats: both limits hold, the window is the newest contiguous run, it is as long as fits, and the measured bytes equal the bytes in the message |
| A follow-up never includes anything from another chat or user | chats → *never includes anything from another chat or another user* | Two people, three chats, distinct marker strings; each follow-up's planner input holds only its own chat's markers |
| A follow-up's query is checked and run exactly as a first question's | chats → *a follow-up's query is checked and run exactly as a first question's*; `bas-analyze-service.test.ts` | The same three plans as a first question and as a follow-up give the same outcomes; a write is refused by the guard, a platform table - the chat tables included - by the role |

Also held: both role scripts withhold both tables and grant neither
sequence (`bas-analyze-grant-guard.test.ts`,
`bas-collector-grant-guard.test.ts`, with a synthetic migration proving
each guard fails when a `bas_analyze_*` table is granted); stored markup is
drawn as text (a name, a question, an answer and a cell holding `<img
onerror>` produce no element); the page no longer carries the removed
text, and nothing on the client stores a conversation or sends an earlier
turn.

283 tests in the twelve files that touch this, all passing on a database
with all 56 migrations.

### Mutations

Each applied to the source by a script, the named files run, the failing
tests read from the output, the source restored byte for byte.
Twenty-four; every one fails at least one test.

| Mutation | Tests that failed |
|---|---|
| `getChat` without the owner in its WHERE | stranger; admin; guessing ids |
| `loadHistory` without the owner (both queries) | stranger; admin; *never includes anything from another chat or another user* |
| `deleteChat` without the owner | stranger; admin; guessing ids |
| `renameChat` without the owner | stranger; admin; guessing ids |
| `listChats` without the owner | stranger; admin; *no parameter names a person*; paging |
| `saveTurn` claiming a chat without the owner | stranger; admin |
| Window without the byte check | two history-limit tests; the 400-chat property; *does not reach past* |
| Window walking oldest first | two history-limit tests; *keeps the newest*; the property; *does not reach past* |
| Window skipping a too-large turn | *when even the newest turn does not fit*; the property; *does not reach past* |
| `wireTurns` spreading the turn | *goes on the wire … without the stored id*; the prompt test's *and no rows* |
| `toPriorTurn` spreading the stored row | *five fields, no more* |
| Stored result without the byte cap | both cap tests |
| Stored result without the row cap | the first cap test |
| `ask.ts` not handing the history on | eight: the follow-up tests, the limit tests, the two that read back the counts |
| `ask.ts` without the full-chat check | the 100-question test; the route's 409 test |
| `guardSql` skipped when earlier turns were sent | the chat follow-up test; two service tests |
| `from_prior` source index not validated | *naming a turn that was not sent is unusable* |
| `bas_analyze_messages` moved to the role's allowlist | the chat follow-up test; two role tests; two role-script tests |
| Screen: a follow-up sent without its chat id | three asking tests |
| Screen: *New chat* keeping the chat | three |
| Screen: a question asked on reopen | nine, first *asks nothing: one GET, no POST* |
| Panel: a title drawn as HTML | *stored markup is text*; the source-text test |
| Panel: a narrow window honouring the remembered choice | the pure rule; *starts closed on a narrow window* |
| Panel: a narrow window writing the choice | **survived the first run**; the test now closes the panel with the same button and reads the key, and fails |

Two of these failed fewer tests than expected, and the record says so
rather than what was hoped: spreading the turn onto the wire, and
spreading the stored row into a turn, fail nothing in the chat file -
`loadHistory` selects only named columns, so there is nothing extra to
spread from a real chat. The pure tests in `bas-analyze-history.test.ts`
and the prompt test are what hold the wire shape.

### The collector's default sequence privilege, observed

`setup-bas-collector-role.sql` sets a default privilege - every new
sequence in `public` grants `USAGE, SELECT` to `bas_collector` - so a new
table's sequence is the collector's the moment a migration creates it. On a
scratch database with the role and that default in place, all 56 migrations
were applied and the role's privileges read back:

```
bas_analyze_chats_chat_id_seq          USAGE f   SELECT f
bas_analyze_messages_message_id_seq    USAGE f   SELECT f
bas_data_gaps_gap_id_seq               USAGE t   SELECT t     (control: the default was in effect)
bas_trend_summaries_summary_id_seq     USAGE t   SELECT t     (control)
sequences the role may use: 29 of 31
table SELECT on either chat table: f, f; any column: f
```

So the migration's own REVOKE covers the default, and the collector has no
privilege on either sequence from the moment the migration lands, before
anybody re-runs the script. The scratch database and role were dropped.

---

## 6. What this does not prove

- **Production's roles were not looked at.** The two role scripts were not
  run against production; that is a person's step (§ 7). The tests build
  the Analyze role from the same list on the test database; the collector
  script's psql test is skipped on a cluster that already has the role.
- **The follow-up rules are the model's to follow.** The dropped-turn case
  was observed once, live, and answered as hoped. The tests mock the model;
  they prove what it is given and what is done with its reply, not what it
  says.
- **Cost ratios are from single runs** against the local database.
- **The captures are from a scratch database** with invented names.

---

## 7. By hand, after the merge

1. The migration applies with the deploy, as every migration does. Analyze
   keeps working before and after: the two tables are withheld, not
   counted, and the migration revokes them itself.
2. **Re-run `scripts/setup-bas-analyze-role.sql` on production**
   (`runbook.md` → *Analyze answers "permission denied" for every
   question* → *Re-run after a migration*). From a checkout that has this
   change: an older one stops at *Unclassified bas_\* object(s)* and
   changes nothing.
3. **Re-run `scripts/setup-bas-collector-role.sql` on production**
   (`runbook.md` → *The collector stops on "permission denied" for a
   bas_\* table or sequence* → *Re-run after a migration*; no password
   needed). Same gate.
4. **Verify**, as the administrator - each script also prints its own
   proof, which must end without `CAN SELECT bas_analyze_…`:

   ```sql
   SELECT r, t, has_table_privilege(r, 'public.' || t, 'SELECT') AS can_select,
          has_any_column_privilege(r, 'public.' || t, 'SELECT') AS any_column
     FROM unnest(ARRAY['bas_analyze', 'bas_collector']) AS r,
          unnest(ARRAY['bas_analyze_chats', 'bas_analyze_messages']) AS t;
   -- four rows, every one f, f

   SELECT s, has_sequence_privilege('bas_collector', 'public.' || s, 'USAGE') AS usage
     FROM unnest(ARRAY['bas_analyze_chats_chat_id_seq',
                       'bas_analyze_messages_message_id_seq']) AS s;
   -- two rows, both f
   ```

5. **In `phb-bas`**, before `bas-mcp/setup_readonly_role_platform.sql` is
   next run: add `bas_analyze_chats` and `bas_analyze_messages` to its
   withheld list. Until then that script refuses to run; the grants it made
   before are unaffected.
6. On the deployed tab: ask a question, reload, and the chat is in the
   panel; open it and the network panel shows one GET and no POST.
