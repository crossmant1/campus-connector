const HEADER = /^(CPS|CSCI)\s+(\d+)\.\s+(.+)\.\s+([0-9]+(?:-[0-9]+)?)\s+Hours\s*$/;
const PREREQUISITE = /\s*Prerequisites?(?:\(s\))?:\s*(.+)$/i;
const CATALOG_YEAR = /(\d{4}-\d{4})\s+Academic Catalog/;

function parseBulletin(text) {
  const yearMatch = text.match(CATALOG_YEAR);
  const catalogYear = yearMatch ? yearMatch[1] : '2026-2027';
  const courses = [];
  let current = null;
  const body = [];

  function flush() {
    if (!current) {
      return;
    }

    const number = parseInt(current.number, 10);
    const raw = body.join(' ').replace(/\s+/g, ' ').trim();
    body.length = 0;
    const finished = current;
    current = null;

    if (number >= 500) {
      return;
    }

    const prerequisiteMatch = raw.match(PREREQUISITE);
    let description = raw;
    let prerequisites = '';
    if (prerequisiteMatch) {
      prerequisites = prerequisiteMatch[1].trim().replace(/\.\s*$/, '');
      description = raw.slice(0, prerequisiteMatch.index).trim();
    }

    courses.push({
      code: `${finished.prefix} ${finished.number}`,
      name: finished.name.trim(),
      credits: finished.credits,
      description,
      prerequisites,
      department: 'Computer Science',
      university: 'University of Dayton',
      catalogYear,
    });
  }

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    const header = trimmed.match(HEADER);
    if (header) {
      flush();
      current = {
        prefix: header[1],
        number: header[2],
        name: header[3],
        credits: header[4],
        closed: false,
      };
      continue;
    }

    if (!current || current.closed || !trimmed || trimmed.startsWith('#')) {
      if (current && !trimmed && body.length > 0) {
        current.closed = true;
      }
      continue;
    }

    body.push(trimmed);
  }

  flush();
  return courses;
}

module.exports = { parseBulletin };
