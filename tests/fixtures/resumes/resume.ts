/** A made-up résumé, laid out as many are. Nobody in it exists, nor does any address or number. */
export const RESUME = `KWABENA OSEI-TUTU
Senior Data Engineer
kwabena.osei@example.com | +65 9123 4567 | linkedin.com/in/kwabena-osei
GitHub: kwabs-codes • Portfolio: kwabs.studio • @kwabs
Blk 123 Acacia Avenue 3 #12-345, Singapore 560123

SUMMARY
Data engineer with nine years in food and freight. Moves slow loads to tools a team can run.

EXPERIENCE
Data Engineer, Fernhollow Dairy, March 2021 - Present
- Moved 14 nightly loads to Airflow and cut the run from 4 hours to 35 minutes.
- Reported to Aurelia Finch, Head of Data, and led four engineers on two sites.
- Checked 1,200,000 rows a night with dbt tests, on a budget of $250,000.

Analyst, Quillon Freight, June 2017 - February 2021
- Built the first stock report in Python and SQL for 38 depots.

EDUCATION
BSc Computer Science, University of Leeds, 2013 - 2016

SKILLS
Python, SQL, dbt, Airflow, Kafka, Node.js, ASP.NET, GitHub Actions

KWABENA OSEI-TUTU, page 2
REFERENCES
Tomasz Kowalski, tomasz@example.com, (020) 7946 0958
Date of birth: 14 March 1994
`;

/** What may be sent of it nowhere, in pieces, so that a half of a detail is found too. */
export const TAKEN: readonly string[] = [
  ...['KWABENA', 'OSEI', 'kwabena', 'osei', 'kwabs', 'studio', 'linkedin.com', 'example.com'],
  ...['9123', '4567', '7946', '0958', 'Acacia', '#12-345', '560123'],
  ...['Aurelia', 'Finch', 'Tomasz', 'Kowalski'],
];

/** What the questions and the better answers need of it. */
export const USED: readonly string[] = [
  ...['Senior Data Engineer', 'Fernhollow Dairy, March 2021 - Present', 'Quillon Freight'],
  ...[
    '14 nightly loads',
    'from 4 hours to 35 minutes',
    'Head of Data',
    '1,200,000 rows',
    '$250,000',
  ],
  ...['38 depots', 'University of Leeds, 2013 - 2016', 'Node.js, ASP.NET, GitHub Actions'],
];
