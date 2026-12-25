# SF Prep

755 Salesforce interview questions with answers, from basic to expert. They cover eight clouds, plus leadership and project stories. Read them in Study mode or test yourself in Practise mode. It also has step-by-step guides, such as deploying with GitHub Actions. Free, with no account.

**Open it now: https://pjangir.github.io/sf-prep/**

| | Website | On your computer |
|---|---|---|
| Setup | None, works on phones too | Python, then double-click to start |
| Notes and progress | Saved in that browser only. Clearing browser data deletes them. | Saved in a file you can back up |
| Your own private questions | No | Yes |

![Home screen with a cloud for each Salesforce product](docs/home.png)

## Run it on your computer

You need [Python 3.8 or newer](https://www.python.org/downloads/) and an internet connection (the page styling loads from the web). On Windows, tick **Add Python to PATH** when you install it.

1. Get the code:

   ```
   git clone https://github.com/pjangir/sf-prep.git
   cd sf-prep
   ```

2. Start it:

   | | Double-click | Or in a terminal |
   |---|---|---|
   | Mac | `start.command` | `python3 server.py` |
   | Windows | `start.bat` | `py server.py` |
   | Linux | | `python3 server.py` |

3. Your browser opens `http://localhost:8000`. Keep the terminal window open while you practise, and press `Ctrl+C` in it to stop.

To get new questions later, run `git pull` and start the app again. Your progress is kept.

## Use it

Tap a cloud to start. The switch above the clouds decides what happens:

- **Study** shows questions with their answers, topic by topic.
- **Practise** asks 10 questions, one at a time. Think or write first, then show the answer. Questions you saved for review come first.

Mark each question **Mastered** or **Review later**. Clouds fill with colour as you master them. Set your interview date to see a countdown.

To choose by cloud, level, role or real-world scenarios, use **Build your own set** further down the page. You can pick more than one choice in each filter. **Save set** keeps your choice on the home page under a name. A saved set stores the filters, not a fixed list, so new questions and your latest marks are included. Each set opens at a short link that works only in the browser that made it. Lists show 15 questions per page.

**Field Service** is a shortcut to topics in Service Cloud. **Reports & Dashboards**, **Packaging & ISV**, **CI/CD & DevOps** and **Recent Releases** are shortcuts to topics in Platform / Core. A question you master in one place is mastered in both.

**Step-by-step guides** are on the home page and inside their topic. They cover deploying to QA, UAT and production with GitHub Actions, and building managed, unlocked and unmanaged packages.

| Key in Practise | Action |
|---|---|
| `Space` | Show or hide the answer |
| `M` | Mastered, then next question |
| `R` | Review later, then next question |
| `←` `→` | Previous or next question |
| `Esc` | Leave the notes box, so the shortcuts work again |

| Study | Practise |
|---|---|
| ![Study mode with questions and open answers](docs/study.png) | ![Practise mode showing one question](docs/practice.png) |

### Levels

| Level | Experience |
|---|---|
| Basic | 0–2 years |
| Intermediate | 2–5 years |
| Expert | 5+ years |
| Hard / Trick | 5+ years, written to catch a memorised answer |

### Can I trust the answers?

The answers were checked in December 2026, mainly against Salesforce documentation, but Salesforce changes three times a year. Check limits, licences and release details again before an interview. The code samples and the workflows in the guides have not been run in a Salesforce org.

- **Corrected** means the first version was wrong or out of date. Open it to see the reason, the sources and the original.
- **Not confirmed** means no official source settled one point in the answer. The note says which.
- **Added by AI** means the question and answer were written by AI, with sources listed under the answer.

Found a mistake? Fix it in `data/questions/` and open a pull request with a link to the documentation.

## Add questions

Add an entry to the file for that cloud in `data/questions/`:

```json
{
  "id": "sales-x-99",
  "cloud": "sales-cloud",
  "topic": "Sales Cloud Essentials",
  "level": "basic",
  "role": "administrator",
  "scenario": true,
  "question": "A rep can't see an opportunity their manager can. What do you check?",
  "answer": "Start with record access.\n\n- Org-wide default\n- Role hierarchy",
  "refs": ["https://help.salesforce.com/..."]
}
```

- `id` must be unique and should never change, because progress is saved against it.
- `cloud`, `level` and `role` must match an `id` in `data/taxonomy.json`.
- `scenario` and `refs` are optional.
- To give topics their own cloud on the home page, add them to `collections` in `data/taxonomy.json`.
- `answer` supports paragraphs, `- ` and `1. ` lists, tables, `**bold**`, `` `code` ``, fenced code blocks and `[links](https://...)`.
- **Pictures:** put the file in `data/images/` and write `![What it shows](images/file.png)` in the answer. To show a picture with the question, add `"image": "images/file.png"` and `"imageAlt": "What it shows"`.

Then check the files:

```
python3 server.py --check
```

### Add a guide

Create `data/guides/my-guide.md`. The file name becomes its link, so don't change it later:

```
title: My guide
summary: One line for the card.
topic: CI/CD & DevOps
order: 3
ref: https://help.salesforce.com/...
---
Text in the same format as an answer, plus `## ` headings.
```

`topic` must match a topic used by a question. `order`, `ref` (repeat it for more sources) and `note` (a warning shown at the end) are optional.

### Questions only you can see

Put a file in the same format in `private/questions/`, for example `private/questions/my-stories.json`. Use the cloud `leadership-projects` for your own project stories, and `private/images/` for private pictures. Git ignores the files you add there.

## Your data

On the website, notes and progress are stored in your browser and are not sent anywhere.

On your computer, everything personal is in the `private/` folder. Git ignores what you add there:

- `private/progress.json`: your notes, marks, saved sets, streak and interview date. Copy this file to back it up or move to another computer. Delete it to start again.
- `private/questions/`: your own questions.

One file in that folder is part of the repository, but never goes on the website: `overrides.json`, which gives some shared answers project wording in the local app.

**Keep real client names out of every file you commit.**

The local app only accepts connections from your own computer.

## Publish the website

GitHub Pages is free for public repositories. Turn it on once: in the repository, open **Settings → Pages** and set **Source** to **GitHub Actions**. If a publish had already failed before that, open the **Actions** tab, choose **Publish website** and run it again.

After that, every push to `main` updates the website in a few minutes. Only `web/` and `data/` are published. If a question file has a mistake, publishing stops and the website keeps its last good version.

## If something goes wrong

| Problem | Fix |
|---|---|
| "Port 8000 is busy" | Nothing to do: the app uses the next free port and opens it. To choose one, run `python3 server.py --port 9000`. |
| Python is not found | Install it from [python.org](https://www.python.org/downloads/), then open a new terminal. |
| Mac blocks `start.command` | Run `python3 server.py` in a terminal instead. |
| The page looks plain or broken | Check your internet connection and refresh. |
| "Not saved" appears | The app has stopped. Start it again; if the page is still open, type in the note once more to save it. |
| A yellow "Question file problem" message | A question file has a mistake. The message names the file and the question. |

## Files

```
server.py          Runs the app and saves progress
start.command/.bat Double-click launchers
web/               The interface (HTML, JavaScript, Tailwind from a CDN)
data/taxonomy.json Clouds, levels and roles
data/questions/    Shared questions, one file per cloud
data/guides/       Step-by-step guides
data/images/       Pictures used by questions (create it when needed)
.github/           Publishes the website after each push
private/           Your own notes, progress and questions (not in Git)
```

## Copyright

SF Prep™ © 2026 Pramod Jangir. All rights reserved.

This is an independent study tool, not affiliated with or endorsed by Salesforce. Salesforce and its product names are trademarks of Salesforce, Inc.
