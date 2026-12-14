# Local agent benchmark

Run **Agent benchmark** manually in GitHub Actions. It uses standard Linux
runners, four pinned Q4_K_M models and no inference credentials. The job
downloads weights from Hugging Face and verifies their SHA-256 hashes.
Each job runs one model on one architecture. Download times include any
curl retries. The first server startup follows checksum verification, so
the OS may already have the file in memory. Restart measures a second
process loading the same file. Neither timing includes the download.

The inference probe repeats a short input 512 times and requests 128
generated tokens. The JSON artifact records actual token counts and
llama.cpp timings. Peak RSS covers the second llama-server process only.

Five fresh OpenCode sessions share that server. Each uses an isolated
stubd daemon and can call only the GET registration tool. A pass requires
a completed tool call and a real HTTP 200 with the exact expected body
on the requested loopback port. The clock starts at OpenCode launch and
includes the HTTP check. The first trial may have a colder prompt cache.
The median includes failures and timeouts, so read it alongside pass counts.

A model missing the task is a benchmark result. Infrastructure errors fail
the job. This single, constrained task measures basic tool use and latency.
It does not measure discovery among competing tools or multi-step recovery.
