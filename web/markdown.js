export const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const WORDS = {
  apex: 'abstract as break catch class continue delete do else enum extends false final finally for get global if implements in insert instanceof interface merge new null on override private protected public return sharing set static super switch testMethod this throw transient trigger true try undelete update upsert virtual void when where while with without inherited',
  javascript: 'async await break case catch class const continue default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while',
  sql: 'select from where and or not in like order by group having limit offset join left right inner outer full on as case when then else end null is distinct union all insert into update values asc desc between exists with',
  json: 'true false null',
  python: 'and as async await break class continue def elif else except False finally for from if import in is lambda None not or pass raise return True try while with yield',
  bash: 'if then else fi for do done case esac function export echo',
  yaml: 'true false null',
};
const SOQL = 'SELECT FROM WHERE AND OR NOT IN LIKE ORDER BY GROUP HAVING LIMIT OFFSET USING SCOPE ASC DESC NULLS FIRST LAST TYPEOF FOR UPDATE WITH USER_MODE SECURITY_ENFORCED FIND RETURNING';
const ALIAS = { js: 'javascript', java: 'apex', soql: 'sql', sh: 'bash', yml: 'yaml', html: 'xml' };
const span = (cls, s) => `<span class="t-${cls}">${esc(s)}</span>`;

function highlight(code, name) {
  const lang = ALIAS[name] || name;
  if (lang === 'xml') {
    return code.replace(/(<!--[\s\S]*?-->)|(<\/?[\w:.-]+|\/?>)|("[^"]*")|([\s\S])/g,
      (m, com, tag, str) => com ? span('com', m) : tag ? span('key', m) : str ? span('str', m) : esc(m));
  }
  if (!WORDS[lang]) return esc(code);
  const words = new Set(WORDS[lang].split(' '));
  const soql = new Set(lang === 'apex' ? SOQL.split(' ') : []);
  const comments = { sql: '--[^\\n]*|/\\*[\\s\\S]*?\\*/', bash: '#[^\\n]*', yaml: '#[^\\n]*', python: '#[^\\n]*', json: '(?!)' }[lang] || '//[^\\n]*|/\\*[\\s\\S]*?\\*/';
  const re = new RegExp(`(${comments})|('(?:\\\\.|[^'\\\\\\n])*'|"(?:\\\\.|[^"\\\\\\n])*"|\`(?:\\\\.|[^\`\\\\])*\`)|(@\\w+)|(\\b\\d[\\d_.]*\\b)|([A-Za-z_$][\\w$]*)|([\\s\\S])`, 'g');
  return code.replace(re, (m, com, str, ann, num, word) => {
    if (com) return span('com', m);
    if (str) return span('str', m);
    if (ann) return span('ann', m);
    if (num) return span('num', m);
    if (word && (words.has(m) || soql.has(m) || (lang === 'sql' && words.has(m.toLowerCase())))) return span('key', m);
    return esc(m);
  });
}

export const image = (src, alt, escaped) => {
  const [s, a] = escaped ? [src, alt] : [esc(src), esc(alt)];
  return `<a class="picture" href="${s}" target="_blank"><img src="${s}" alt="${a}" loading="lazy"></a>`;
};

export const slug = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function inline(text) {
  return text.split(/(`[^`\n]+`)/).map(part => {
    if (/^`[^`]+`$/.test(part)) return `<code>${esc(part.slice(1, -1))}</code>`;
    return esc(part)
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/!\[([^\]\n]*)\]\((images\/[\w./-]+)\)/g, (m, alt, src) => image(src, alt, true))
      .replace(/\[([^\]\n]+)\]\(q:([\w-]+)\)/g, '<a href="#/study?at=$2">$1</a>')
      .replace(/\[([^\]\n]+)\]\(guide:([\w-]+)(?:\/([\w-]+))?\)/g, (m, label, id, at) => `<a href="#/guide?id=${id}${at ? `&at=${at}` : ''}">${label}</a>`)
      .replace(/\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  }).join('');
}

const LABEL = /^((?:Added example|Example|Solutions?|Fix(?:es)?|Best practice|Rule of thumb|Mitigations?|Setup(?: steps)?|Steps|Options?|Design|Situation|Trade-offs?)\b[^:.\n]{0,40}:)/;
const paragraph = text => {
  const label = text.match(LABEL)?.[1];
  const body = label ? `<strong>${esc(label)}</strong>${inline(text.slice(label.length))}` : inline(text);
  return `<p>${body.replace(/\n/g, '<br>')}</p>`;
};

const cells = row => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => inline(c.trim().replace(/\\\|/g, '|')));

function table(rows) {
  const [head, , ...body] = rows.map(cells);
  const tr = (row, tag) => `<tr>${row.map(c => `<${tag}>${c}</${tag}>`).join('')}</tr>`;
  return `<div class="overflow-x-auto" tabindex="0" role="region" aria-label="Table"><table><thead>${tr(head, 'th')}</thead><tbody>${body.map(r => tr(r, 'td')).join('')}</tbody></table></div>`;
}

export function markdown(source) {
  const lines = source.split('\n');
  const out = [];
  let i = 0;
  const take = test => {
    const block = [];
    while (i < lines.length && test(lines[i])) block.push(lines[i++]);
    return block;
  };
  const special = /^(```|## |[-*] |\d+\. |\|)/;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (line.startsWith('```')) {
      i++;
      const code = take(l => !l.startsWith('```')).join('\n');
      i++;
      out.push(`<div class="code"><button type="button" data-copy>Copy</button><pre tabindex="0"><code>${highlight(code, line.slice(3).trim().toLowerCase())}</code></pre></div>`);
    } else if (line.startsWith('## ')) {
      i++;
      out.push(`<h2 id="s-${slug(line.slice(3))}">${inline(line.slice(3))}</h2>`);
    } else if (/^[-*] /.test(line)) {
      out.push(`<ul>${take(l => /^[-*] /.test(l)).map(l => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`);
    } else if (/^\d+\. /.test(line)) {
      const start = parseInt(line, 10);
      out.push(`<ol start="${start}">${take(l => /^\d+\. /.test(l)).map(l => `<li>${inline(l.replace(/^\d+\. /, ''))}</li>`).join('')}</ol>`);
    } else if (line.startsWith('|') && /^\|[\s:|-]+\|?$/.test(lines[i + 1] || '')) {
      out.push(table(take(l => l.startsWith('|'))));
    } else {
      const first = lines[i++];
      out.push(paragraph([first, ...take(l => l.trim() && !special.test(l))].join('\n')));
    }
  }
  return out.join('');
}
