# GRN Visualizer

Explore and compare directed gene regulatory networks. Node.js and Express parse your files. The browser runs the analysis, computes initial layouts in a web worker and uses D3.js to move nodes as you drag.

## Run locally

Run these commands in the project directory with Node.js 22 or newer and npm.

```sh
npm ci
npm start
```

Open [127.0.0.1:3000](http://127.0.0.1:3000). No API key is required. The server binds to the loopback interface by default. Copy `.env.example` to `.env` to set local options, including `PORT` and `GRN_HOST`. Use `npm run dev` to restart on code changes.

## Try the Schade network

1. **Explore** opens the optimized weights for 21 nodes and 31 connections. Press `/` to search for `RAP1`. Click the gene to inspect its links, or drag it to the right and watch `RPH1` follow. The gene you drag stays where you drop it while its neighbors settle.
2. **Compare** shows **Initial weights** (A) and **Optimized weights** (B) with shared positions and zoom. The table matches directed pairs by ID and calculates B minus A. All 31 weights differ. Select **Sign changed** to isolate the two sign changes, then click a row to highlight that connection.
3. **Analytics** lets you sort nodes by degree or betweenness, inspect groups and self-loops, and find shortest paths. Try `RAP1` to `REB1`. The two-step path passes through `HSF1`.
4. In **Explore → Ask network**, try “Show self-loops” or “Which nodes have the most connections?” Filters control link visibility. Answers and analytics use the full network.

Use **Layout** to adjust link distance, link strength, node repulsion and gravity. Gravity pulls nodes toward the center of the network. These settings change the drawing only. **Reset layout** restores the starting view.

Degree counts a self-loop twice, once in each direction. Betweenness measures how often a node lies on shortest directed paths, counting each link as one step. Components ignore direction. Cyclic groups contain mutually reachable nodes or a single node with a self-loop.

Use **Saved workspaces** to keep the graph, comparison and layout in browser storage. Uploaded sheets are snapshots. Reopen the original file to choose another sheet. **Export** offers SVG diagrams, CSV tables and printable reports you can save as PDF.

## Import data

Choose **Import** for samples or uploads. The server parses files in memory. Limits are 500 nodes and 5,000 unique directed connections per network, 10 MiB per file and 64 MiB declared expanded size for XLSX archives.

### Excel, CSV and TSV

Use an adjacency matrix with unique row and column names. This example has a negative link from A to B and a positive link from B to C.

```csv
,A,B,C
A,0,-1.5,0
B,0,0,2
C,0,0,0
```

- The parser reads rows as sources by default. A header such as `cols regulators/rows targets` makes columns the sources. Choose **Import settings → Regulators in matrix** to override detection.
- Excel files (`.xlsx`, `.xls`) default to `network_optimized_weights`, then `network_weights`, then `network`, then the first nonempty sheet. Use the worksheet selector to change networks.
- Zero and blank matrix cells mean no connection. Blank cells produce a warning. In automatic mode a matrix containing only 0 and 1 is unweighted unless its sheet name ends in `weight` or `weights`. Choose **Weighted** to interpret a 1 as a positive weight.

### SIF and GraphML

SIF accepts numeric or named interactions with optional weights. List an isolated node on its own line.

```text
A -1.5 B
B activates C 2
D
```

For GraphML (`.graphml`, `.xml`), provide one graph with unique node IDs and declared endpoints. The parser reads `label` or `name`, `weight` or `strength`, and `type`, `interaction` or `sign`. It resolves GraphML key declarations.

Green arrows show activation, red bars show repression and gray links have unspecified signs. Thickness reflects absolute weight. The parser preserves missing weights as `null`. It rejects duplicate directed pairs and invalid numeric values.

## Optional OpenAI interpretation

Local mode recognizes common questions in the browser. To enable **Use OpenAI for questions**, set `OPENAI_API_KEY` in the server environment and restart the server. You can set `OPENAI_MODEL` to override the default in [server/assistant.js](server/assistant.js). See the [OpenAI quickstart](https://developers.openai.com/api/docs/quickstart) and [function calling guide](https://developers.openai.com/api/docs/guides/function-calling).

When enabled, OpenAI receives the question, including any identifiers you type. The uploaded graph stays out of the request. The model chooses an operation, the server validates it and the browser computes the answer. Failed requests fall back to local interpretation.

The server has no user authentication. Keep the API key out of browser code and source control. Anyone who can reach an enabled interpretation endpoint may incur API charges. Restrict access before deploying a public demo.

## HTTP API

| Request | Input and result |
| --- | --- |
| `GET /api/sample` | Set `dataset` to `schade` (default), `dahlquist`, `proteins` or `demo`. Returns a network. |
| `POST /api/upload` | Send one multipart file named `networkFile`. Returns a network. |
| `GET /api/config` | Returns a Boolean `aiAvailable` field indicating whether the server has an API key. |
| `POST /api/interpret` | Send JSON such as `{"question":"Show self-loops"}` (1–1,000 characters). Returns `{"query":{"intent":"loops","source":null,"target":null}}` for a loop query. |

Pass `sheet` (Excel only), `orientation` (`auto`, `rows`, `columns`) and `mode` (`auto`, `weighted`, `unweighted`) as optional query parameters for sample workbooks or form fields for uploads.

Successful network requests return `{ success: true, data: { nodes, edges, meta } }`. Nodes have `id` and `label`. Edges contain `source`, `target`, `type` and a nonnegative `weight` or `null`. Metadata includes sheet names, matrix orientation, weight availability and warnings. API errors return `{ success: false, error }`.

## Tests

```sh
npm test
npx playwright install chromium
npm run test:ui
```

The Node tests cover imports, graph calculations and API behavior. The Playwright suite exercises the interface in Chromium.

## Credits and license

Inspired by [GRNsight](https://github.com/dondi/GRNsight), developed by the Loyola Marymount University Bioinformatics and Biomathematics Groups. The sample GraphML files identify GRNsight v1.18 as their exporter. Project code is licensed under BSD-3-Clause.
