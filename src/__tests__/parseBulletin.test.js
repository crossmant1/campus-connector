const { parseBulletin } = require('../database/parseBulletin');

const FIXTURE = `# 2026-2027 Academic Catalog

# Computer Science

### Courses

CPS 309. Topics in Computer Science. 1-4 Hours

 Lectures or laboratory work in areas of current interest.

CSCI 350. Data Structures & Algorithms. 3 Hours

 Dynamic nonlinear data structures. Prerequisite(s): CSCI 151 or CPS 151.

CSCI 501. Advanced Programming and Data Structures. 3 Hours

 A bridge course for students who already have a programming background.
`;

describe('parseBulletin', () => {
  test('keeps undergraduate courses and reads code, hours, and prerequisites', () => {
    const courses = parseBulletin(FIXTURE);

    expect(courses).toHaveLength(2);
    expect(courses.map((course) => course.code)).toEqual(['CPS 309', 'CSCI 350']);

    const dataStructures = courses[1];
    expect(dataStructures.name).toBe('Data Structures & Algorithms');
    expect(dataStructures.credits).toBe('3');
    expect(dataStructures.description).toBe('Dynamic nonlinear data structures.');
    expect(dataStructures.prerequisites).toBe('CSCI 151 or CPS 151');
    expect(dataStructures.department).toBe('Computer Science');
    expect(dataStructures.university).toBe('University of Dayton');
    expect(dataStructures.catalogYear).toBe('2026-2027');

    expect(courses[0].credits).toBe('1-4');
    expect(courses[0].prerequisites).toBe('');
  });
});
