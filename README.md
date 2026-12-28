# GRN Visualizer

This is a web app for looking at gene regulatory networks (basically, which genes turn other genes on or off). You give it a spreadsheet and it draws the network. Then you can drag genes around, follow a path from one gene to another, or compare two versions of the same network.

I made it because I kept losing my place in the spreadsheet every time I followed a connection from one column to another. I just wanted to click a gene and see where it goes.

It uses D3.js for the drawing and a small Node.js/Express server to read the files.

## How to run it

You need Node.js 22 or newer.

```sh
npm ci
npm start
```

Then go to http://127.0.0.1:3000. You don't need a database or an API key.

If port 3000 is already taken, copy `.env.example` to `.env` and change `PORT`. If you want to change the code, use `npm run dev` so the server restarts by itself.

## Things to try

The app opens with the Schade network, which has 21 genes and 31 connections.

- Press `/` and search for `RAP1`. Click it to see its links, then drag it and watch the genes around it move too.
- Go to Analytics and look for the shortest path from `RAP1` to `REB1`. It's two steps and goes through `HSF1`.
- Open Compare to see the network before and after the weights were optimized. All 31 weights changed, but only 2 of them switched sign. Pick "Sign changed" to see just those two.
- In Explore, type "Which nodes have the most connections?" in the Ask network box.

Green arrows mean activation and red bars mean repression. Gray means the file didn't say which one it is. A thicker line means a bigger weight.

You can save your work in the browser with Saved workspaces. You can also export the graph as an SVG, the tables as CSV, or a report you can print to PDF.

## Using your own file

Click Import. It reads Excel, CSV, TSV, SIF and GraphML files.

A spreadsheet should be a table with gene names across the top and down the side:

```csv
,A,B,C
A,0,-1.5,0
B,0,0,2
C,0,0,0
```

Here A represses B, and B activates C. A 0 or an empty cell means there's no connection.

**Check which way your arrows point.** This one got me. Some spreadsheets put the regulators in the rows and others put them in the columns. My first version always assumed rows, so every arrow in the Schade network came out backwards. Now it looks at the header for something like `cols regulators/rows targets`. If it still guesses wrong, you can change it in Import settings under "Regulators in matrix". The tests also compare the Excel file with the GraphML and SIF versions of the same network, so I'd notice if it broke again.

A few other things that might confuse you:

- If your Excel file has more than one sheet, it looks for `network_optimized_weights`, then `network_weights`, then `network`. If none of those are there, it takes the first sheet that isn't empty. You can switch sheets in the app.
- If the table only has 0s and 1s, it's treated as unweighted, unless the sheet name ends in `weight` or `weights`. Choose Weighted if your 1s are real weights.
- You'll get an error if the same connection is listed twice or a weight isn't a number.
- The limit is 500 genes, 5,000 connections and 10 MiB per file. Excel files also can't be bigger than 64 MiB once they're unzipped.

SIF files are just one connection per line. The weight at the end is optional, and a gene with no connections goes on its own line:

```text
A -1.5 B
B activates C 2
D
```

For GraphML, use one graph per file and give every node its own ID.

## What the numbers mean

- **Degree** is how many links a gene has. A gene that links to itself counts twice, once going out and once coming in.
- **Betweenness** is how often a gene sits on the shortest path between two others. It counts steps and ignores the weights.
- **Components** are groups of genes that are connected in any direction.
- **Cyclic groups** are genes that can all reach each other by following the arrows. One gene with a link to itself also counts.

Filters only hide links on the screen. The numbers always use the whole network.

## Asking questions with OpenAI (optional)

The question box already understands common questions without any AI. If you want it to handle more, put an `OPENAI_API_KEY` in `.env`, restart the server and turn on "Use OpenAI for questions".

Only your question gets sent to OpenAI, not your file. OpenAI picks what kind of question it is, and my code works out the answer from the graph. If the request fails, it goes back to the normal version.

There's no login on this app. If you put it online with your key, anyone who finds it can use up your credits, so please don't do that without adding some protection first.

## API

| Request | What it does |
| --- | --- |
| `GET /api/sample` | Returns a sample network. Set `dataset` to `schade`, `dahlquist`, `proteins` or `demo`. |
| `POST /api/upload` | Reads a file sent as `networkFile` and returns the network. |
| `GET /api/config` | Tells you if the server has an OpenAI key. |
| `POST /api/interpret` | Takes `{"question": "Show self-loops"}` and returns `{ query }` with the type of question. Needs an OpenAI key. |

For samples and uploads you can also send `sheet`, `orientation` (`auto`, `rows` or `columns`) and `mode` (`auto`, `weighted` or `unweighted`).

Both give you back `{ success: true, data: { nodes, edges, meta } }`. If something goes wrong you get `{ success: false, error }`.

## Tests

```sh
npm test
```

That covers reading files, the graph math and the API. There are browser tests too:

```sh
npx playwright install chromium
npm run test:ui
```

## Credits

The idea came from [GRNsight](https://github.com/dondi/GRNsight), made by the Bioinformatics and Biomathematics Groups at Loyola Marymount University. The sample GraphML files were exported from GRNsight v1.18.

The code is under the BSD-3-Clause license.
