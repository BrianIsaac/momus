import { describe, expect, it } from 'vitest';
import { MAX_PASSES, redact, settle } from '../../../shared/redact/redact.ts';

/**
 * Measures how long this process works on something, in milliseconds. A busy machine makes the clock
 * run on while the process waits for its turn, and that is not counted.
 *
 * @param work - What to do.
 */
function timeOf(work: () => void): number {
  const before = process.cpuUsage();
  work();
  const { user, system } = process.cpuUsage(before);
  return (user + system) / 1_000;
}

/** Sentences with names or contacts in them, and what must be left. Every person is made up. */
const CAUGHT: readonly (readonly [given: string, left: string])[] = [
  // Names that follow words which announce one.
  ['My manager Sarah asked me to lead it.', 'My manager [name] asked me to lead it.'],
  ['My manager, Xiulan, disagreed.', 'My manager, [name], disagreed.'],
  ["My manager O'Brien-Smith said yes.", 'My manager [name] said yes.'],
  ['my manager sarah said no', 'my manager [name] said no'],
  ['Our old tech lead Okonkwo left in May.', 'Our old tech lead [name] left in May.'],
  ['My manager at Stripe was Tomasz.', 'My manager at Stripe was [name].'],
  ["Hi, I'm Oluwaseun and I build pipelines.", "Hi, I'm [name] and I build pipelines."],
  ['I am Ngozi Adeyemi, a nurse.', 'I am [name], a nurse.'],
  ['My name is Xiulan Zhao.', 'My name is [name].'],
  ['my name is xiulan zhao and i am a nurse', 'my name is [name] and i am a nurse'],
  ['My manager at Deutsche Bank was Tomasz.', 'My manager at Deutsche Bank was [name].'],
  ['my manager kwabena said no', 'my manager [name] said no'],
  ['I had a friend whose name was Wren.', 'I had a friend whose name was [name].'],
  ["My sister's name is Yui.", "My sister's name is [name]."],
  ['I reported to Kwabena.', 'I reported to [name].'],
  ['A designer called Bronagh drew it.', 'A designer called [name] drew it.'],
  ['I reported to Dr Venkataraman.', 'I reported to Dr [name].'],
  ['Mrs. de Souza and mr van dijk met.', 'Mrs. [name] and mr [name] met.'],
  ['His name is Kwabena.', 'His name is [name].'],
  ['She is called Bronagh.', 'She is called [name].'],
  ['Mrs. Osei-Bonsu signed it off.', 'Mrs. [name] signed it off.'],
  [
    'My colleagues Bronagh, Kwabena and Yui helped.',
    'My colleagues [name], [name] and [name] helped.',
  ],
  // Names on their own: at the start, in the middle, two at once, with a surname, owning something.
  ['Priya and I rebuilt the importer.', '[name] and I rebuilt the importer.'],
  ['Bronagh and I rebuilt the importer.', '[name] and I rebuilt the importer.'],
  [
    'We were a week late, so I asked Daniel Whitcombe for two more people and moved the date.',
    'We were a week late, so I asked [name] for two more people and moved the date.',
  ],
  [
    'Tom and Aisha tested it while I wrote the fix.',
    '[name] and [name] tested it while I wrote the fix.',
  ],
  ["I took over Rachel's accounts.", "I took over [name]'s accounts."],
  ['I worked closely with Mark on the rota.', 'I worked closely with [name] on the rota.'],
  ['Grace and I split the work.', '[name] and I split the work.'],
  ["I'm Bronagh, by the way.", "I'm [name], by the way."],
  ['Me and Kwabena wrote it.', 'Me and [name] wrote it.'],
  ['Will told me it was late.', '[name] told me it was late.'],
  ['Me and Mark and Will and Grace shipped it.', 'Me and [name] and [name] and [name] shipped it.'],
  ['I told Sarah, Mark, May and Will.', 'I told [name], [name], [name] and [name].'],
  // Names in a script without capitals, after words that announce one, and titles in small letters.
  ['My manager 王伟 said no.', 'My manager [name] said no.'],
  ['My manager محمد said no.', 'My manager [name] said no.'],
  ["Hi, I'm प्रिया.", "Hi, I'm [name]."],
  ['i asked mr tan', 'i asked mr [name]'],
  ['then i spoke to dr venkataraman about it', 'then i spoke to dr [name] about it'],
  ['My neighbour Kwabena helped.', 'My neighbour [name] helped.'],
  // First names of the list, written with their accents.
  ['I worked with José García.', 'I worked with [name].'],
  ['Then José García left.', 'Then [name] left.'],
  ['Then Chloë Dubois left.', 'Then [name] left.'],
  ['Then François Dubois left.', 'Then [name] left.'],
  ['Then Björn left.', 'Then [name] left.'],
  ['Then Siobhán left.', 'Then [name] left.'],
  ['Víctor told me it was late.', '[name] told me it was late.'],
  // Surnames that begin with small words, and one title more.
  ['I am Ana de la Cruz.', 'I am [name].'],
  ['Dr. Ana de la Cruz came.', 'Dr. [name] came.'],
  ['My manager Juan de los Santos said no.', 'My manager [name] said no.'],
  ['My colleague Ana de las Casas left.', 'My colleague [name] left.'],
  ['My manager Ravi s/o Kumar said no.', 'My manager [name] said no.'],
  ['My manager Priya d/o Raman said no.', 'My manager [name] said no.'],
  ['My manager Ravi S/O Kumar said no.', 'My manager [name] said no.'],
  ['My name is Priya D/O Raman.', 'My name is [name].'],
  ['I am Ravi S/O Kumar Pillai.', 'I am [name].'],
  ['My manager Ravi S/o Kumar said no.', 'My manager [name] said no.'],
  ['Then Priya D/o Raman left.', 'Then [name] left.'],
  ['My name is Fatima al-Sayed.', 'My name is [name].'],
  ['Mr al-Sayed and mr al-sayed met.', 'Mr [name] and mr [name] met.'],
  ['Mdm Tan signed.', 'Mdm [name] signed.'],
  ['My manager Mdm Tan signed.', 'My manager Mdm [name] signed.'],
  // Handles.
  ['Find me as @jane_smith.', 'Find me as [contact].'],
  ['It is @jsmith_dev, if you want it.', 'It is [contact], if you want it.'],
  ['Follow me at @janesmith.', 'Follow me at [contact].'],
  ['My handle is kwabena_a on Discord.', 'My handle is [contact] on Discord.'],
  // Email addresses, written and spoken.
  ['Write to jo.bloggs+work@mail.example.com.', 'Write to [contact].'],
  ['My email is jane at example dot com.', 'My email is [contact].'],
  ['my email is k o f i at example dot co dot uk', 'my email is [contact]'],
  ['It is jane dot smith at example dot com, thanks.', 'It is [contact], thanks.'],
  ['Email me: jane [at] example [dot] com', 'Email me: [contact]'],
  ['It is jane(at)example(dot)com.', 'It is [contact].'],
  ['It is jane.smith {at} mail.example.museum today.', 'It is [contact] today.'],
  ['It is jane @ example.com.', 'It is [contact].'],
  // The same with a mark in the domain that no domain has, or that a program put there.
  ['It is john.smith@acme\u2011labs.com today.', 'It is [contact] today.'],
  ['It is kwabena.tan@my_company.co.uk today.', 'It is [contact] today.'],
  ['It is kwabena.tan@acme\u2013labs.com today.', 'It is [contact] today.'],
  ['It is kwabena.tan@mail.my_company.museum today.', 'It is [contact] today.'],
  ['It is kwabena.tan@exq\u0301ample.museum today.', 'It is [contact] today.'],
  ['It is jo@example.com;kim.app@example.org today.', 'It is [contact];[contact] today.'],
  ['It is kwabena.tan@mail.ex*am|ple.com today.', 'It is [contact] today.'],
  ['Reach jo.smith@gmail,com', 'Reach [contact]'],
  ['See my page @ https://example.org/jo?a=b now.', 'See my page @ [contact] now.'],
  ['Write to kwabena.tan@acmelabs,com.', 'Write to [contact].'],
  ['It is kwabena.tan @ gmail,example.com', 'It is [contact]'],
  ['It is kwabena.tan@acme&co.com,jo@x.org', 'It is [contact],[contact]'],
  ['It is kwabena.tan@gmail,example.com today.', 'It is [contact] today.'],
  ['It is kwabena.tan@acme&co.com, or kim@example.org.', 'It is [contact], or [contact].'],
  ['It is kwabena @ my_company.com today.', 'It is [contact] today.'],
  ['It is kwabena @ my_company.museum today.', 'It is [contact] today.'],
  ['It is kwabena dot tan at acme dash labs dot com, ok.', 'It is [contact], ok.'],
  ['My email is kwabena at my underscore company dot com.', 'My email is [contact].'],
  ['It is kwabena@my.co,uk today.', 'It is [contact] today.'],
  ['It is kwabena@my.com,sg today.', 'It is [contact] today.'],
  // A profile without "http" after an "@", or after an "at" in brackets.
  ['Find me @ github.com/kwabena now.', 'Find [contact] now.'],
  ['Find me@github.com/kwabena now.', 'Find [contact] now.'],
  ['Find me @github.com/kwabena now.', 'Find [contact] now.'],
  ['Find me (at) github.com/kwabena now.', 'Find [contact] now.'],
  ['Find me(at)github.com/kwabena now.', 'Find [contact] now.'],
  ['Find me [at] github dot com/kwabena now.', 'Find [contact] now.'],
  ['Find me <at> github.com/kwabena now.', 'Find [contact] now.'],
  ['Find me {at} github.com/kwabena now.', 'Find [contact] now.'],
  ['See: @ github.com/kwabena.', 'See: @ [contact].'],
  ['(I am @ linkedin.com/in/kwabena-tan-99/)', '(I [contact])'],
  ['Find me @ medium.com/@kwabena, or call.', 'Find [contact], or call.'],
  ['Find me @ github.com/KwabenaTan?tab=repositories#top now.', 'Find [contact] now.'],
  ['Find me @ facebook.com/100012345 now.', 'Find [contact] now.'],
  ['Find me @ www.github.com/sarah-chen now.', 'Find [contact] now.'],
  ['Find me @ kwabena.studio/about now.', 'Find [contact] now.'],
  ['Find me @ github,com/kwabena now.', 'Find [contact] now.'],
  ['Contact jo.smith at github.com/kwabena now.', 'Contact [contact] now.'],
  // What stands after the slash is still looked at for itself, so none of it is left behind.
  ['Mail jo@example.com/Sarah Chen now.', 'Mail [contact] now.'],
  ['Mail jo@example.com/kim@example.org now.', 'Mail [contact]/[contact] now.'],
  ['Mail jo@example.com/14 Acacia Avenue now.', 'Mail [contact]/[contact] now.'],
  ['Mail jo@example.com/+44 7700 900123 now.', 'Mail [contact] now.'],
  ['Mail jo@example.com/ or [contact]/x now.', 'Mail [contact]/ or [contact]/x now.'],
  // And with such a mark before the "@".
  ['It is kwabena\u2011tan@example.com today.', 'It is [contact] today.'],
  ['It is o\u2019hare@example.com today.', 'It is [contact] today.'],
  // Phone numbers.
  ['Call me on 07700 900 123 after six.', 'Call me on [contact] after six.'],
  ['My number is +44 20 7946 0958.', 'My number is [contact].'],
  ['It was (555) 010-0199.', 'It was [contact].'],
  ['My mobile is 9123 4567.', 'My mobile is [contact].'],
  ['my number is oh double seven double oh nine hundred one two three', 'my number is [contact]'],
  ['ring oh seven seven double oh nine oh oh one two three', 'ring [contact]'],
  ['The desk is on 9123 4567.', 'The desk is on [contact].'],
  ['Call me on 91234567.', 'Call me on [contact].'],
  // Digits spoken as words, where "double two" is two of them.
  ['Call me on nine one double two three four five.', 'Call me on [contact].'],
  ['my number is double nine eight seven six five four', 'my number is [contact]'],
  ['triple nine one two three four', '[contact]'],
  ['nine one two double three four five', '[contact]'],
  ['my number is nine one two three... four five six seven', 'my number is [contact]'],
  ['my number is nine one two three, and uh, four five six seven', 'my number is [contact]'],
  ['Call me on nine one two three and four five six seven.', 'Call me on [contact].'],
  [
    'My number is o seven seven double o nine nought nought one two three.',
    'My number is [contact].',
  ],
  ['Call me on nine one two three \u2013 four five six seven.', 'Call me on [contact].'],
  ['My number is 8123 double four five six.', 'My number is [contact].'],
  ['My number is 8123, four five \u2013 6 seven.', 'My number is [contact].'],
  ['My number is 8123, uh, four five six seven.', 'My number is [contact].'],
  ['Call me on nine one two three\u2026 four five six seven.', 'Call me on [contact].'],
  ['Call me on nine one two and three four five six.', 'Call me on [contact].'],
  // Numbers that words mark as a way to reach somebody.
  ['You can get me on 91234567.', 'You can get me on [contact].'],
  ['Contact me: 4155550132', 'Contact me: [contact]'],
  ['Best number: 5550199', 'Best number: [contact]'],
  ['ph 5550199', 'ph [contact]'],
  ['WhatsApp 98765432', 'WhatsApp [contact]'],
  ['Reach me on 555 0199 or by post.', 'Reach me on [contact] or by post.'],
  ['Call me at 9 on 34567890 most evenings.', 'Call me at 9 on [contact] most evenings.'],
  ['You can ring 5550199 after six.', 'You can ring [contact] after six.'],
  ['My mobile is still 6500-8000.', 'My mobile is still [contact].'],
  ['Call 91234567 or 5550199.', 'Call [contact] or [contact].'],
  ['WhatsApp 9123 4567/8123 4567', 'WhatsApp [contact]/[contact]'],
  ['Call 91234567 regarding refunds.', 'Call [contact] regarding refunds.'],
  // Numbers that nothing marks, with the shape of a telephone number.
  ['Here it is: 4155550132.', 'Here it is: [contact].'],
  ['It is 81234567, thanks.', 'It is [contact], thanks.'],
  ['0065 9123 4567', '[contact]'],
  ['9123.4567', '[contact]'],
  ['9123\u20134567', '[contact]'],
  ['9 1 2 3 4 5 6 7', '[contact]'],
  ['65 9123 4567', '[contact]'],
  ['98765 43210', '[contact]'],
  ['415.555.0132', '[contact]'],
  ['555-0199', '[contact]'],
  ['From 65 9123 4567 I got calls.', 'From [contact] I got calls.'],
  ['That was in 2023 9123 4567 is the desk.', 'That was in 2023 [contact] is the desk.'],
  ['It is 06.12.34.56.78.', 'It is [contact].'],
  ['Nine one two three. Four five six seven.', '[contact].'],
  ['It is +372 5123 456.', 'It is [contact].'],
  ['The 07700 900123 users rang.', 'The [contact] users rang.'],
  // A telephone number right after the number of a thing.
  ['We met in room 5 9123 4567 is the desk.', 'We met in room 5 [contact] is the desk.'],
  ['It was ticket 12345 (020) 7946-0958.', 'It was ticket 12345 [contact].'],
  ['It was in room 5 9123 4567 99 I think.', 'It was in room 5 [contact] 99 I think.'],
  ['We had about 5 9123 4567 is my line.', 'We had about 5 [contact] is my line.'],
  // Numbers that show who somebody is.
  ['My NRIC is S1234567D.', 'My NRIC is [contact].'],
  ['It says S1234567D on it.', 'It says [contact] on it.'],
  ['my nric s1234567d', 'my nric [contact]'],
  ['My passport is 533380006.', 'My passport is [contact].'],
  ['my account number is 12345678', 'my account number is [contact]'],
  ['It was 123-45-6789 then.', 'It was [contact] then.'],
  // Web addresses.
  ['See www.example.museum today.', 'See [contact] today.'],
  ['I am on about.me/jane.', 'I am on [contact].'],
  ['See https://example.com/jane?tab=1.', 'See [contact].'],
  ['It is on janesmith.dev, with the code.', 'It is on [contact], with the code.'],
  ['My page is linkedin.com/in/jane-smith.', 'My page is [contact].'],
  ['Have a look at jane smith dot com', 'Have a look at [name] [contact]'],
  ['See socket.io/jane for it.', 'See [contact] for it.'],
  // Postal addresses.
  ['I live at 14 Acacia Avenue, Leeds LS1 4AB.', 'I live at [contact].'],
  ['i live at 14 acacia avenue with my sister', 'i live at [contact] with my sister'],
  ['Post it to Flat 3, 22 Old Mill Road.', 'Post it to [contact].'],
  [
    'I live at number 14, and the street is Acacia Avenue.',
    'I live at [contact], and the street is [contact].',
  ],
  [
    'It is 14 Acacia Avenue, which is in Leeds, LS1 4AB.',
    'It is [contact], which is in Leeds, [contact].',
  ],
  ['Block 123 Ang Mo Kio Avenue 6, Singapore 560123', '[contact]'],
  ['Our office was at PO Box 118.', 'Our office was at [contact].'],
  ['It was in Austin, TX 78701.', 'It was in Austin, [contact].'],
  ['It is at S(560123).', 'It is at [contact].'],
  ['i live at flat 3, 14 acacia avenue, leeds ls1 4ab', 'i live at [contact], leeds [contact]'],
  ['I live in CA 94043.', 'I live in [contact].'],
];

/** Sentences with nothing to hide, many of which look as though they had. */
const UNTOUCHED: readonly string[] = [
  'I cut the nightly run from 3 hours to 40 minutes.',
  'I will mark the ticket as done, and I may grant access later.',
  'I worked at Oscar for two years.',
  'I joined Dave as its tenth engineer.',
  'We sold it to Albert Health.',
  'We worked with Oscar Health.',
  'The shop was on Baker Street for years.',
  "I'm QA on that team.",
  'Our client Barclays wanted it by Friday.',
  "I'm British and I'm fluent in French.",
  "I'm AWS certified, and I'm Senior Engineer on paper.",
  'My manager approved it on Monday.',
  'My manager also said that it reported to Finance.',
  "I'm Google certified and I'm Kubernetes certified.",
  "I taught at St Mary's School.",
  'My manager Monday morning was not amused.',
  'We served 10 000 000 requests between 2019 and 2023.',
  'From 2019 - 2023 I led the team, on version 10.15.7.',
  'Revenue went from 1,200,000 to 3,450,000 dollars.',
  'We moved from ASP.NET to Node.js and socket.io.',
  'It ran on an M1 8GB laptop and copied files to S3.',
  'We shipped in May, then again in June and August.',
  'I looked at the logs, and at 9 I called the vendor.',
  'I was 10 minutes down the road when it failed.',
  'In 2021 Google Drive went down for us.',
  'I left Google and I joined a hospital.',
  'We started before the dot com bubble.',
  'One, two, three: that was the whole release.',
  'The MR was open for 200 ms, and nobody saw it.',
  'My role as an engineer, in Python, was to test.',
  'The order number is 2023-10-14.',
  // Words and places that look like a name once its accents are left out, and a title in small letters.
  'We drank rosé in a café and I sent my résumé.',
  'We opened the San José office.',
  'I moved from San Diego to Santa Monica.',
  'We used mdm software on every laptop.',
  // Digits spoken as words that are no telephone number.
  'We tried one hundred, two hundred, three hundred, four hundred.',
  'The count went one two three four five six.',
  'We rolled double five and triple three.',
  'Call me at nine thirty, ten forty or eleven fifty.',
  'Our best number was ninety, ninety-one, ninety-two, ninety-three.',
  'My number is 100 000 one day and less the next.',
  'I counted one, two, three and four, five, six, seven.',
  // A figure, and counting that has nothing to do with it.
  'Our number was 4000. One, two, three months later it was double.',
  'Call me on 4417. One, two, three things matter.',
  'Our contact number was 1200 then one two three weeks later none.',
  'Our number was one two three. 4000 came later.',
  'Our number was 4000... one, two, three months later it was double.',
  'Our number was 4000\u2026 one, two, three months later it was double.',
  'Our number was 4000; one, two, three months later it was double.',
  'Our number was 1200 and one two three weeks later none.',
  'Our number was 4000. 2, one, two, three.',
  // Software, files and firms that are named like a web address.
  'We used java.io and System.IO, then Spring.io.',
  'It is set in config.dev, and it ran on fly.io.',
  'I worked at booking.com for a year.',
  'We put @Override on it and moved to @angular2/core.',
  // Small letters where a title would be.
  'i opened an mr yesterday, and the mr was merged after our dr drill',
  'i spoke to dr who fixed it',
  'we ran dr drills and then dr failover',
  // Figures: a unit or a counted thing after them.
  'We went from 6000-8000 daily users.',
  'We had 6500 1200 rows.',
  'We served 91234567 requests a day.',
  'We tried 100 500 1000 users.',
  'We onboarded 91234567 new B2B customers.',
  'We logged 81234567 page-views.',
  'We went to 81234567 QPS.',
  'It was 81234567 to 91234567 users.',
  'It came to 91234567 yen.',
  'We tested 6123 7234 8345 users.',
  'It wrote 9123-9567 MB in all.',
  'Our call centre took 91234567 calls.',
  'WhatsApp had 98765432 active daily users.',
  'It was 91234567% of nothing.',
  // Figures: what stands before them.
  'The range 8000-8999 is reserved.',
  'It went from 91234567 to 98765432.',
  'It was between 9123-9567.',
  'Revenue was 91234567.',
  'Our bill was 91234567, and our ARR was 8123 4567.',
  'We processed 4155550132 in a week.',
  'We cut it to about 91234567.',
  'It cost $91234567.',
  'The loss was 0.91234567.',
  'The limit is 4294967295.',
  'Our mobile revenue reached 91234567.',
  // Figures: two that read as a range, round ones, thousands in groups of three.
  'It was 6000-8000, or 8000-8999.',
  'On the call 45000000 was the figure.',
  'It went 9 8 7 6 5 4 3 2 1.',
  'It came out at 65000000.',
  'It came out at 912 345 678, then at 1 012 345 678.',
  // The number of a thing, a date, a version, the address of a machine.
  'We reviewed PR 12345 and CR 10234.',
  'Merged PR 12345 on the day.',
  'I closed ticket 91234567.',
  'The code is 91234567.',
  'My order number is 91234567.',
  'My order number is 12-9123-4567.',
  'The tracking number is 1234 5678 9012 3456, ISBN 978 0 306 40615 7.',
  'We made about 12 345 678 901 of them.',
  'The ticket was #91234567.',
  'Reach me on 2023-10-14.',
  'Phone: 192.168.100.200',
  'We pinned react@19.0.12.',
  'We pinned react@18.2.0,socket.io and vue@3.4/fly.io.',
  'We ran scp a user@host:/srv/x.txt twice.',
  // A comma or another mark after a word that looks like the front of an address of mail.
  'We paid 5 @ retail,net of tax.',
  'We sold 4 boxes@$5,net 30 days.',
  'We sold 4 boxes@5,net 30 days.',
  'It was 1,200 users @ 3,50 each.',
  'Come at 10:30,info desk.',
  'Lunch @ noon,then a talk.',
  'We sell it @ "com" prices.',
  'The front@desk,then the back.',
  'I asked team@work, com is an ending.',
  'I sat with team@work,co-founders too.',
  'Thanks @kwabena,app is down.',
  'We ran git clone git@github:org/repo once.',
  'We ran ssh ops@my_app twice.',
  'We wrote it to root@server/dev/sda.',
  'We pinned react@19,io.js later.',
  'In Q4 2FA went live, and on S3 2FA came later.',
  'We closed CA 10234 today.',
  'We grew in 2019 2020 2021.',
  'We visited 40 High Street shops.',
];

/**
 * What redaction is known to miss, one or two of each kind that the handover lists. The consent
 * screen says that not every name is caught.
 */
const MISSED: readonly string[] = [
  // Names.
  'Then Bronagh fixed the build.',
  'I worked with Kwabena and Yui.',
  'Kwabena told me it was late.',
  'Then Mark fixed it.',
  'i worked with grace on the rota',
  'My team lead, whom I liked, was kwabena.',
  'MY MANAGER SARAH SAID NO.',
  'My manager J. Smith said no.',
  'My manager van Dijk said no.',
  'SarahChen and priya2 wrote it.',
  'I joined Priya for lunch.',
  'I met 王伟 there.',
  '我的经理王伟说不行。',
  'Herr Schmidt came.',
  'Captain Okafor came.',
  'mdm tan signed.',
  // Handles and web addresses.
  'It is @quillrota, I think.',
  'See kwabena.me for it.',
  'See kwabena.studio for it.',
  // Streets.
  'I LIVE AT 12 BAKER STREET.',
  'send it to 221b baker street london',
  'My address is 10 Jalan Besar.',
  'My address is Hauptstraße 5, Berlin.',
  // Numbers.
  'You have it: 34567890.',
  'Call me on 4417.',
  'Call me on four four one seven.',
  'It is 5550199.',
  'It is 912 345 678, as I said.',
  'Ring 91234567x.',
  'My number is ninety-one twenty-three forty-five sixty-seven.',
  'It is nine one two three... four five six seven.',
  'My number is 9123. Four five six seven.',
  'My number is 9123 then four five six seven.',
  // What else shows who somebody is.
  'I was born on 14 March 1995.',
];

/** What it finds only a part of. */
const PARTLY_MISSED: readonly (readonly [given: string, left: string])[] = [
  ['My manager Sar ah said no.', 'My manager [name] ah said no.'],
  ['My name is Nguyen Thi Minh Khai.', 'My name is [name] Khai.'],
  ['I spoke to Zhang Wei yesterday.', 'I spoke to Zhang [name] yesterday.'],
  ['My manager Ravi a/l Kumar said no.', 'My manager [name] a/l Kumar said no.'],
  ['My manager sarah chen said no.', 'My manager [name] chen said no.'],
  ['It is jane@example.', 'It is [name]@example.'],
  ['It is kwabena@acme!labs.museum.', 'It is kwabena@acme!labs.museum.'],
  ['It is kwabena@acme labs.com.', 'It is kwabena@acme [contact].'],
  ['It is kwabena&tan@example.com.', 'It is kwabena&[contact].'],
  ['It is kwabena@acme, com.', 'It is kwabena@acme, com.'],
  ['It is kwabena.tan@acme,museum.', 'It is kwabena.tan@acme,museum.'],
  ['It is kwabena@acme-net.', 'It is kwabena@acme-net.'],
  ['It is kwabena@acme:org/x.', 'It is kwabena@acme:org/x.'],
  ['It is kwabena @ acme,net.', 'It is kwabena @ acme,net.'],
  ['It is kwabena.tan [at] gmail,net now.', 'It is kwabena.tan [at] gmail,net now.'],
  ['It is kwabena.tan(at)gmail,info now.', 'It is kwabena.tan(at)gmail,info now.'],
  ["It is mary.o'brien @ gmail,net now.", "It is [name].o'brien @ gmail,net now."],
  ["It is mary.o'brien@gmail-net now.", "It is [name].o'brien@gmail-net now."],
  ['It is kofi.mensah+jobs @ gmail,net now.', 'It is [name].mensah+jobs @ gmail,net now.'],
  ['It is k12345.tan @ gmail,net now.', 'It is k12345.tan @ gmail,net now.'],
  ['It is kwabena@gmail,me now.', 'It is kwabena@gmail,me now.'],
  ['It is kwabena.tan@\ngmail.com now.', 'It is kwabena.tan@\n[contact] now.'],
  ['It is kwabena.tan@\ngmail,com now.', 'It is kwabena.tan@\ngmail,com now.'],
  ['It is kwabena.tan@gmail.\ncom now.', 'It is kwabena.tan@gmail.\ncom now.'],
  ['It is kwabena.tan\uff20gmail.com now.', 'It is kwabena.tan\uff20[contact] now.'],
  ['It is kwabena.tan      @ gmail,com now.', 'It is kwabena.tan      @ gmail,com now.'],
  ['Find me @ github.com / kwabena now.', 'Find [contact] / kwabena now.'],
  ['Find me @ github.com?tab=kwabena now.', 'Find [contact]?tab=kwabena now.'],
  ['Find me @ github.com:443/kwabena now.', 'Find [contact]:443/kwabena now.'],
  ['Mail jo@example.com/Kwabena Tan now.', 'Mail [contact] Tan now.'],
  ['Mail jo@example.com/9123 4567 now.', 'Mail [contact] 4567 now.'],
  ['It is kwabena @acme,example.com.', 'It is kwabena @acme,[contact].'],
  ['It is kwabena@3acme,net.', 'It is kwabena@3acme,net.'],
  ['It is kwabena @ 3acme,example.com.', 'It is kwabena @ 3acme,[contact].'],
  ['It is kwabena@my.site,net.', 'It is [contact],net.'],
  ['My email is kwabena at acme,com.', 'My email is kwabena at acme,com.'],
  ['It is kwabena@acmecom.', 'It is kwabena@acmecom.'],
  ['It is kwabena@acme-net+jo@example.org.', 'It is kwabena@[contact].'],
  ['It is kwabena @ acme,edu/jo @ example,org.', 'It is kwabena @ acme,edu/[contact].'],
  ['It is jo@acme-labs-kwabena.tan @ example,org.', 'It is [contact] @ example,org.'],
  ['I live at #08-12 Tampines Central 1.', 'I live at [contact] Tampines Central 1.'],
];

/** What it takes though nobody is meant. A change that makes this list longer needs a reason. */
const TAKEN_BY_MISTAKE: readonly (readonly [given: string, left: string])[] = [
  ['I am Confident.', 'I am [name].'],
  ['My team lead Was Great.', 'My team lead [name].'],
  ['Kafka and I got on.', '[name] and I got on.'],
  ['We moved to github.com.', 'We moved to [contact].'],
  ['Mail\u2013jo@example.com now.', '[contact] now.'],
  ['See jo@example.com,fly.io now.', 'See [contact] now.'],
  ['We met at team@work;dev box is on.', 'We met at [contact] box is on.'],
  ['We ran first_last@host:app there.', 'We ran [contact] there.'],
  ['We put node.js @ work,app and db.', 'We put [contact] and db.'],
  ['Email @ sign,com port.', '[contact] port.'],
  ['Lunch @ noon/example.com sells it.', '[contact] sells it.'],
  ['Mail jo@acme.museum,app is down.', 'Mail [contact] is down.'],
  ['Mail jo@acme.com,sg office.', 'Mail [contact] office.'],
  ['Mail jo@example.com/Slack today.', 'Mail [contact] today.'],
  ['Clone git@example.com/org/repo first.', 'Clone [contact] first.'],
  ['Ping first_last @ work,app now.', 'Ping [contact] now.'],
  ['We deploy @ noon...app goes live.', 'We [contact] goes live.'],
  ['We sync @ standup..net was down.', 'We [contact] was down.'],
  ['We sold 4 boxes@S$5,net 30 days.', 'We sold 4 [contact] 30 days.'],
  ['We sold 4 boxes@US$5,net 30 days.', 'We sold 4 [contact] 30 days.'],
  ['We bought 4 units@USD5,net 30 days.', 'We bought 4 [contact] 30 days.'],
  ['We bought 4 units@RM5,net 30 days.', 'We bought 4 [contact] 30 days.'],
  ['My order number is 123 9123 4567.', 'My order number is 123 [contact].'],
  ['We use @media_query in CSS.', 'We use [contact] in CSS.'],
  ['We used the Laura Ashley brand.', 'We used the [name] brand.'],
  ['I lived in Leon for a year.', 'I lived in [name] for a year.'],
  ['We made 4155550132 last year.', 'We made [contact] last year.'],
  ['One two three four five six seven, go.', '[contact], go.'],
  ['Call me on extension four four one seven. One two three.', 'Call me on extension [contact].'],
  [
    'Our number was 4000, one, two, three months later it was double.',
    'Our number was [contact] months later it was double.',
  ],
];

/** Every sentence above, as it is given. */
const ALL_GIVEN: readonly string[] = [
  ...[...CAUGHT, ...PARTLY_MISSED, ...TAKEN_BY_MISTAKE].map(([given]) => given),
  ...UNTOUCHED,
  ...MISSED,
];

describe('redact', () => {
  it.each(CAUGHT)('turns "%s" into "%s"', (given, left) => {
    expect(redact(given)).toBe(left);
  });

  it.each(UNTOUCHED)('leaves "%s" alone', (sentence) => {
    expect(redact(sentence)).toBe(sentence);
  });

  it.each(MISSED)('is known to miss what is in "%s"', (sentence) => {
    expect(redact(sentence)).toBe(sentence);
  });

  it.each(PARTLY_MISSED)('is known to turn "%s" into no more than "%s"', (given, left) => {
    expect(redact(given)).toBe(left);
  });

  it.each(TAKEN_BY_MISTAKE)('is known to turn "%s" into "%s" by mistake', (given, left) => {
    expect(redact(given)).toBe(left);
  });

  it('changes nothing the second time, because the backend redacts again', () => {
    for (const given of ALL_GIVEN) {
      const once = redact(given);
      expect(redact(once)).toBe(once);
    }
  });

  it('settles well before the bound, on every sentence here and on a long list of names', () => {
    const lists = [
      `I told Sarah, ${'Mark, May, Will and Grace and '.repeat(50)}Hope.`,
      `${'Mark and May and Will and Grace and '.repeat(50)}Sarah left.`,
      `Call ${'5550199 or '.repeat(50)}5550198.`,
    ];
    for (const given of [...ALL_GIVEN, ...lists]) {
      expect(settle(given).passes, given).toBeLessThan(MAX_PASSES);
    }
    expect(
      lists
        .slice(0, 2)
        .map((list) => redact(list))
        .join(),
    ).not.toMatch(/Mark|May|Will|Grace|Hope/);
  });

  it('handles several kinds in one text, line by line', () => {
    expect(redact('Priya Nair\npriya@example.com\n07700 900123\nSkills: SQL, Excel')).toBe(
      '[name]\n[contact]\n[contact]\nSkills: SQL, Excel',
    );
  });

  it('leaves no bracket of a mark that a longer address runs into', () => {
    expect(redact('See https://example.com/?to=jo@example.com now')).toBe('See [contact] now');
  });

  /** Marks that somebody may type, or a program put, in the place of a full stop. */
  const MARKS = [
    ...',;:!?/\\|*&%$#=~^`\'"(){}[]<>+-_\u00b7\u2022\u2026\u3002\uff0c\u3001\u2019\u201c\u201d\u2013\u2014',
  ];

  it.each([
    ...['jo.smith@gmail|com', 'jo@Gmail|Com', 'jo-smith@163|com', 'jo@mail.gmail|com'],
    ...['jo@acme-labs|org', 'jo@acme|co|uk', 'jo@acme|co.uk', 'jo@acme.co|uk', 'jo@acme.com|sg'],
    ...[
      'jo@my.site|com',
      'jo@my.site&shop|com',
      'jo.smith@acme|net',
      'jo_smith@acme|de',
      'jo.smith@mail|acme|io',
    ],
    ...['jo @ acme.co|uk', 'jo @ gmail|com', 'jo@ gmail|com', 'jo @gmail|com', 'jo [at] gmail|com'],
    ...['jo.smith @ acme|net', 'jo.smith @ gmail|example.com', 'jo @ gmail|example.com'],
    ...['jo @ acme|example.co|uk', 'jo@acme|example.com', 'jo@acme|labs|com'],
  ])('takes %s whole with any mark in the place of |, where a full stop should be', (address) => {
    for (const mark of MARKS) {
      const given = `Mail ${address.replaceAll('|', mark)} now.`;
      expect(redact(given), given).toBe('Mail [contact] now.');
    }
  });

  it.each([',', ';', '!', '?', '|', '&', '*', '\u3002', '\uff0c', '\u2026'])(
    'takes one with one word before the "@" whole with "%s" before an ending that is a word or a place',
    (mark) => {
      for (const ending of ['net', 'io', 'de', 'app', 'sg']) {
        expect(redact(`Mail jo@acme${mark}${ending} now.`)).toBe('Mail [contact] now.');
      }
    },
  );

  it.each([',', ';', ':', '!', '-', '\u2013', '/', '&'])(
    'takes an address whose ending is in capitals after "%s"',
    (mark) => {
      expect(redact(`Mail jo@acme${mark}COM now.`)).toBe('Mail [contact] now.');
    },
  );

  it.each([
    ...['kwabena.tan@acme&co.com|jo@example.org', 'jo.smith@gmail,com|kim@acme;com'],
    ...['jo@gmail,com|kim.tan@acme.org', 'jo @ gmail,com|kim @ acme/org'],
    ...['jo@gmail,com|kim @ acme,com', 'jo @ gmail,com|kim@acme,com'],
    ...[
      'jo@acme.com|kim.tan@acme,net',
      'jo @ acme.com|kim@example.org',
      'jo.smith @ acme-labs.co.uk|kim@gmail,com',
    ],
    ...['jo@acme:org|kim@acme,com', 'jo.smith@acme=net|kim@acme-com'],
  ])('takes both of two addresses that a mark parts without a blank: %s', (both) => {
    for (const mark of [...MARKS, '.']) {
      const given = `Mail ${both.replace('|', mark)} now.`;
      // Some marks may stand before an "@" as well, so they can go with the second address.
      expect(redact(given), given).toMatch(/^Mail \[contact\].?\[contact\] now\.$/u);
    }
  });

  it('takes a long text without slowing down', () => {
    const texts = [
      'a.'.repeat(30_000),
      '1 '.repeat(30_000),
      'Aa '.repeat(20_000),
      'my '.repeat(20_000),
      'jo@a.com/b '.repeat(5_000),
      `jo@a.com${'/b'.repeat(30_000)}`,
    ];
    const took = timeOf(() => {
      texts.forEach((text) => {
        redact(text, { ownName: 'Bronagh Quill' });
      });
    });
    expect(took).toBeLessThan(3000);
  }, 30_000);
});

describe('redact, on chains that are found one link at a time', { timeout: 30_000 }, () => {
  /** The longest answer the backend keeps, less one character. */
  const LONG = 9_999;

  it.each(
    ['Mark Obi and ', 'May Okafor and ', 'Will de Souza and '].flatMap((link) =>
      [11, 40].map((count) => [count, link] as const),
    ),
  )('leaves no name in %i times "%s"', (count, link) => {
    const once = redact(`We met ${link.repeat(count)}Sarah.`);

    expect(once).toBe(`We met ${'[name] and '.repeat(count)}[name].`);
    expect(redact(once)).toBe(once);
  });

  it('takes a whole chain at once, in a text as long as a web page', () => {
    const { text, passes } = settle(`${'Mark Obi and '.repeat(8_000)}I left.`);

    expect(text === `${'[name] and '.repeat(8_000)}I left.`).toBe(true);
    expect(passes).toBe(2);
  });

  it('settles a text of the longest kind that holds a chain', () => {
    const chain = redact(`We met ${'May 王 and '.repeat(12)}Sarah.`);
    const page = redact(chain + ' so'.repeat(LONG).slice(0, LONG - chain.length));

    expect(page).toHaveLength(LONG);
    expect(redact(page)).toBe(page);
  });

  it('settles every made-up chain, short or long', () => {
    const links = [
      ...['Mark Obi and ', 'May and ', 'Grace Lee Tan and ', 'Will de Souza and Mark and '],
      ...['May Okafor and Mark, ', 'Mark Obi & ', 'Hope al-Sayed and\u00a0', 'May 王 and Obi and '],
      ...['5550199 or ', '91234567.', '@foo_1', 'jane@foo_1', 'com.', 'Mark@foo_1 and '],
      ...['Sarah Mark Health and '],
    ];
    const ends = ['Sarah.', 'I left.', 'May Obi said so.', 'nobody.', ''];
    for (const link of links) {
      for (const end of ends) {
        for (const count of [1, 2, 9, 10, 11, 12, 25, 60]) {
          const given = `Call me or ${link.repeat(count)}${end}`;
          const once = redact(given);
          expect(redact(once), given).toBe(once);
        }
      }
    }
  });

  it.each([
    [
      'We met Sarah and May Okafor Rob S/O Kumar and Mark Obi and Sarah.',
      'We met [name] and [name] S/O Kumar and [name] and [name].',
    ],
    ['I told May Okafor Rob Obi and I left.', 'I told [name] [name] and I left.'],
  ])('takes from "%s" what it took link by link', (given, left) => {
    expect(redact(given)).toBe(left);
  });

  it.each(['@foo_1', '91234567.'])(
    'keeps only a mark of a long text that is still changing after much work, as with "%s"',
    (link) => {
      const given = link.repeat(LONG / link.length);
      const { text, passes } = settle(given);

      expect(text).toBe('[contact]');
      expect(redact(text)).toBe(text);
      expect(passes).toBeLessThan(2 * MAX_PASSES);
    },
  );

  it.each(['Name', 'Contact'])('marks a person who is called %s once', (ownName) => {
    const once = redact(`Then ${ownName} left. Ring 07700 900 123.`, { ownName });

    expect(once).toBe('Then [name] left. Ring [contact].');
    expect(redact(once, { ownName })).toBe(once);
  });
});

/** Characters that are not drawn, and two of them together. */
const UNSEEN: readonly (readonly [name: string, unseen: string])[] = [
  ['a joiner of graphemes', '\u034f'],
  ['a space of no width', '\u200b'],
  ['a soft hyphen', '\u00ad'],
  ['a joiner of words', '\u2060'],
  ['a byte order mark', '\ufeff'],
  ['a vowel separator of Mongolian', '\u180e'],
  ['a choice of how an emoji looks', '\ufe0f'],
  ['a tag', '\u{e0041}'],
  ['a filler of Korean', '\u3164'],
  ['a control character', '\u0001'],
  ['two of them', '\u034f\u200b'],
];

describe('redact, on text with characters nobody sees', { timeout: 30_000 }, () => {
  /** What is one number or one address, and is taken whole without such a character in it. */
  const DETAILS = [
    ...['+44 20 7946 0958', '(020) 7946-0958', '020 8946 0958', '9123 4567', '0044 20 7946 0958'],
    ...['jo.smith@example.com', 'Jo.Smith99@Example-Shop.co.uk', 'jo dot smith at example dot com'],
    ...['github.com/johnsmith', 'linkedin.com/in/JohnSmith', 'https://www.example.com/jo/1?a=b'],
    ...['jo@github.com/johnsmith', 'jo@medium.com/@johnsmith'],
    ...['john99.github.io/me', '@john_99', '14 Acacia Avenue', 'S1234567D', 'SW1A 1AA'],
  ];

  it.each(DETAILS)('takes %s whole when there is none in it', (detail) => {
    expect(redact(`It is ${detail} today.`)).toBe('It is [contact] today.');
  });

  it.each(UNSEEN)('takes a number and an address whole with %s at any place in it', (_, unseen) => {
    for (const detail of DETAILS) {
      for (let at = 1; at < detail.length; at += 1) {
        const given = `It is ${detail.slice(0, at)}${unseen}${detail.slice(at)} today.`;
        expect(redact(given), JSON.stringify(given)).toBe('It is [contact] today.');
      }
    }
  });

  it.each(UNSEEN)('takes them whole with %s after every character', (_, unseen) => {
    for (const detail of DETAILS) {
      const given = `It is ${[...detail].join(unseen)} today.`;
      expect(redact(given), JSON.stringify(given)).toBe('It is [contact] today.');
    }
  });

  it.each([
    [
      'a word before a number',
      'Ring me on\u200b020 8946\u200b 0958.',
      'Ring me on\u200b[contact].',
    ],
    [
      'a word before a plus',
      'Ring me on\u200b+44 20 7946\u200b 0958.',
      'Ring me on\u200b[contact].',
    ],
    ['a word before a bracket', 'Ring\u200b(020) 7946 0000 now.', 'Ring\u200b[contact] now.'],
    ['a word after a number', '+44 20 7946\u200b 0958\u200bis mine.', '[contact]\u200bis mine.'],
    ['a figure before a number', 'Flat 12\u200b91234567 now.', 'Flat 12\u200b[contact] now.'],
    ['a sentence after an address', 'jo@exam\u200bple.com\u200bNow go.', '[contact]\u200bNow go.'],
    ['a word before a name', 'My manager\u200bSarah Chen left.', 'My manager\u200b[name] left.'],
  ])('takes them whole when one parts %s', (_, given, left) => {
    expect(redact(given)).toBe(left);
  });

  it.each([
    ['said', 'Ring nine one two three four five six\u200bseven now.', 'Ring [contact] now.'],
    [
      'said in one stretch',
      'nine\u200bone\u200btwo\u200bthree\u200bfour\u200bfive\u200bsix',
      '[contact]',
    ],
    ['of a street', 'It is 14\u200bAcacia Avenue now.', 'It is [contact] now.'],
    ['after a figure', 'Unit 12\u200b020794609\u200b58 now.', 'Unit [contact] now.'],
  ])('takes a number %s whole when one stands where a space would', (_, given, left) => {
    expect(redact(given)).toBe(left);
  });

  it.each([
    ['ON\u200b@john_\u200b99, yes', 'ON\u200b[contact], yes'],
    ['on\u200bwww.jo\u200bhnsmith.com\u200bnow', '[contact]'],
    ['14 Acacia Ave\u200bnue\u200b now', '[contact]\u200b now'],
    ['12\u200b+44 20 \u200b7946 0958\u200bis', '12\u200b[contact]\u200bis'],
    ['on\u200bj\u200bo@example.co\u200bm', '[contact]'],
    ['91\u200b23 4567\u200bis', '[contact]\u200bis'],
    ['ON\u200bS123\u200b4567D\u200b是', 'ON\u200b[contact]\u200b是'],
    ['jo@exam\u200bple.com\u200band', '[contact]'],
  ])(
    'takes a detail whole that has such characters both in it and beside it: %j',
    (given, left) => {
      expect(redact(given)).toBe(left);
    },
  );

  it.each([
    ['Room 5|(020) 7946-09|58', 'Room 5|[contact]'],
    ['Room 5|9123 4|567', 'Room 5|[contact]'],
    ['Flat 12|9123 4|567', 'Flat [contact]'],
    ['v2|9123 4|567', 'v2|[contact]'],
    ['Room 5|9123 4|567|99', 'Room 5|[contact]|99'],
    ['about 5|9123 4|567|is', 'about 5|[contact]|is'],
    ['nine o|ne two three four five six seven|please', '[contact]|please'],
    ['Ticket 12345|+65 9123 4|567|now', 'Ticket 12345|[contact]|now'],
    ['v2|9|1|2|3| |4|5|6|7|x', 'v2|[contact]|x'],
    ['x|14|A|cacia Avenue|on', 'x|[contact]|on'],
    ['v2|9|12|3 4|5|67|x', 'v2|[contact]|x'],
    ['x|nine one two th|ree|four f|ive six seven|x', 'x|[contact]|x'],
    ['v2|9|12|3 4|5|6|7|x', 'v2|[contact]|x'],
    ['It is 14|Acacia Ave|nue|now.', 'It is [contact]|now.'],
    ['I live at|14 Aca|cia Ave|nue|now.', 'I live at|[contact]|now.'],
    ['It is 14 A|cacia Avenue|now.', 'It is [contact]|now.'],
    ['At 14 Acacia Avenue, Le|eds LS|1 4A|B|now', 'At [contact]|now'],
    ['Flat 3|, 22 Old| Mill Ro|ad|Leeds', '[contact]|Leeds'],
    ['my email is j|o at exam|ple dot com', 'my email is [contact]'],
    ['my email is|jo at exa|mple dot c|om|ok', 'my email is|[contact]|ok'],
    ['my em|ail is jo at example d|ot com|ok', 'my em|ail is [contact]|ok'],
  ])(
    'reads each of several for itself, as a blank or as nothing, so that %j is %j',
    (given, left) => {
      expect(redact(given.replaceAll('|', '\u200b'))).toBe(left.replaceAll('|', '\u200b'));
    },
  );

  it('does not count those that stand beside a blank, whatever is read for them', () => {
    const given = 'So| it| is| v2|9123| 4|567|x| and| so| on.'.replaceAll('|', '\u200b');
    const left = 'So| it| is| v2|[contact]|x| and| so| on.'.replaceAll('|', '\u200b');

    expect(redact(given)).toBe(left);
  });

  it.each([
    ['Then Bron|agh Qu|ill left.', 'Then [name] left.'],
    ['Then|Bron|agh Quill|left.', 'Then|[name]|left.'],
    ['Then Bron|agh Q|ui|ll|left.', 'Then [name]|left.'],
    ['Then|Bronagh|Quill|left.', 'Then|[name]|left.'],
  ])('takes the own name of the person in two parts whole: %j is %j', (given, left) => {
    const text = given.replaceAll('|', '\u200b');

    expect(redact(text, { ownName: 'Bronagh Quill' })).toBe(left.replaceAll('|', '\u200b'));
  });

  it('takes a detail whole with any two in it and one on either side, wherever others stand before', () => {
    const others = 'A so\u00adft hy\u00adphen he\u00adre, th\u00adere.';
    const details = ['9123 4567', '(020) 7946-0958', 'jo.smith@example.com', '14 Acacia Avenue'];
    for (const detail of details) {
      for (let one = 1; one < detail.length - 1; one += 1) {
        for (let two = one + 1; two < detail.length; two += 1) {
          const parts = [detail.slice(0, one), detail.slice(one, two), detail.slice(two)];
          const before = others.slice(0, 7 * ((one + two) % 5));
          const given = `${before} See|${parts.join('|')}|now`.replaceAll('|', '\u200b');
          const left = redact(given).replaceAll('\u200b', '').slice(before.length);
          expect(left, JSON.stringify(given)).toMatch(/^ ?(?:See)?\[contact\](?:now)?$/);
        }
      }
    }
  });

  it('takes an address whole when one parts a letter in it from its accent', () => {
    expect(redact('Mail jose\u200b\u0301@example.com now.')).toBe('Mail [contact] now.');
    expect(redact('We ate cre\u200b\u0300me.')).toBe('We ate crè\u200bme.');
  });

  it.each([
    [
      'a number goes on in the next line',
      'Ring +44 20 7946\n0958 now.',
      'Ring [contact]\n0958 now.',
    ],
    ['a rare name has one in it', 'Then Bron\u200bagh left.', 'Then Bron\u200bagh left.'],
    [
      'a street has six in it and beside it, of which one stands where a space would',
      'See v2\u200b14\u200bAc\u200bac\u200bia A\u200bvenue\u200bx now.',
      'See v2\u200b14\u200bAc\u200bac\u200bia A\u200bvenue\u200bx now.',
    ],
    [
      'a number that is said has six in it and beside it, of which one stands where a space would',
      'See v2\u200bnine o\u200bne two th\u200bree\u200bfour five si\u200bx seven\u200bx now.',
      'See v2\u200bnine o\u200bne two th\u200bree\u200bfour five si\u200bx seven\u200bx now.',
    ],
    [
      'an identity number has six in it and one in place of each blank beside it',
      'It is\u200bS\u200b1\u200b2\u200b3\u200b4\u200b5\u200b67D\u200bnow.',
      'It is\u200bS\u200b1\u200b2\u200b3\u200b4\u200b5\u200b67D\u200bnow.',
    ],
    [
      'one that starts with two letters has as many',
      'It is\u200bA\u200bB\u200b1\u200b2\u200b3\u200b4\u200b56C\u200bnow.',
      'It is\u200bA\u200bB\u200b1\u200b2\u200b3\u200b4\u200b56C\u200bnow.',
    ],
    [
      'a number in figures has eight in it and one in place of each blank beside it',
      'It is\u200b0\u200b2\u200b0\u200b7\u200b9\u200b4\u200b6\u200b0\u200b958\u200bnow.',
      'It is\u200b0\u200b2\u200b[contact]\u200bnow.',
    ],
    [
      'a handle has six in it and one in place of the blank before it',
      'It is\u200b@\u200bj\u200bo\u200bh\u200bn\u200b_\u200b99 now.',
      'It is\u200b[contact]\u200b99 now.',
    ],
    [
      'one stands in an address of mail right after what could be the end of it, before a capital',
      'Mail jo@mail.example.co\u200bUK now.',
      'Mail [contact]\u200bUK now.',
    ],
    [
      'one stands there in the address of a profile',
      'See linkedin.com/in/jane.de\u200bSouza now.',
      'See [contact]\u200bSouza now.',
    ],
  ])('leaves all or part of a detail, which is a known limit, when %s', (_, given, left) => {
    expect(redact(given)).toBe(left);
  });

  it.each([
    ['a word right after an address', 'Mail jo@a.com\u200band go.', 'Mail [contact] go.'],
    ['a word right before an address', 'See\u200bwww.example.com now.', '[contact] now.'],
    ['the start of a word', 'I told Mark\u200beting so.', 'I told [name]\u200beting so.'],
    [
      'a word right after the full stop that ends an address',
      'Mail jo@example.com.\u200bThen we shipped.',
      'Mail [contact] we shipped.',
    ],
    [
      'a figure right after a number',
      'Ring 9123 4567\u200b2019 was good.',
      'Ring [contact] was good.',
    ],
    ['a figure right before a number', 'Flat 12\u200b9123 4567 is it.', 'Flat [contact] is it.'],
  ])('takes %s by mistake, where only such a character parts the two', (_, given, left) => {
    expect(redact(given)).toBe(left);
  });

  it('takes a name whole that one of them breaks, where the unbroken name is found', () => {
    expect(redact('I met John S\u200bmith today.')).toBe('I met [name] today.');
    expect(redact('I met Jo\u200bhn today.')).toBe('I met [name] today.');
    expect(redact('Then Bron\u200bagh left.')).toBe('Then Bron\u200bagh left.');
    expect(redact('Then Bron\u200bagh left.', { ownName: 'Bronagh' })).toBe('Then [name] left.');
  });

  it.each([
    ['nothing to take', 'We won 👩\u200d💻 \u2764\ufe0f, می\u200cخواهم, re\u00adport\u202f€.'],
    ['a figure in it', 'We had 12\u200b000 users and 3\u200b8 tickets.'],
  ])('leaves every character of a text with %s as it was written', (_, given) => {
    expect(redact(given)).toBe(given);
  });

  it('leaves such characters around what it takes', () => {
    expect(redact('👩\u200d💻 \u200f9123\u200b4567\u200f می\u200cخواهم \u2764\ufe0f')).toBe(
      '👩\u200d💻 \u200f[contact]\u200f می\u200cخواهم \u2764\ufe0f',
    );
  });

  it.each(['\u2009', '\u202f', '\u3000', '\u2800'])(
    'takes a number and an address whole with the blank %j in it',
    (blank) => {
      expect(redact(`Ring +44 20 7946 09${blank}58 now.`)).toBe('Ring [contact] now.');
      expect(redact(`Ring +44${blank}20${blank}7946${blank}0958 now.`)).toBe('Ring [contact] now.');
      expect(redact(`I live at 14${blank}Acacia Avenue.`)).toBe('I live at [contact].');
    },
  );

  it('changes nothing more when it is done twice', () => {
    for (const [, unseen] of UNSEEN) {
      for (const text of [
        'Ring Mark Obi and May on 020 7946 0958.',
        'My name is Jo Lee, jo@a.com',
      ]) {
        for (let at = 0; at <= text.length; at += 1) {
          const once = redact(`${text.slice(0, at)}${unseen}${text.slice(at)}`);
          expect(redact(once), JSON.stringify(once)).toBe(once);
        }
      }
    }
  });

  it('takes a long text of them without slowing down', () => {
    const texts = ['\u200b'.repeat(60_000), '1\u200b'.repeat(30_000), 'A\u200ba '.repeat(15_000)];
    const took = timeOf(() => {
      for (const text of texts) {
        redact(text, { ownName: 'Bronagh Quill' });
      }
    });
    expect(took).toBeLessThan(3000);
  });
});

describe('redact, given the name of the person', () => {
  it.each([
    ['Bronagh Quill', 'Then Bronagh fixed it.', 'Then [name] fixed it.'],
    ['Bronagh Quill', 'then bronagh quill fixed it', 'then [name] fixed it'],
    ['Bronagh Quill', "It was Quill's idea.", "It was [name]'s idea."],
    ['José Núñez', 'They asked Nunez and Núñez.', 'They asked [name] and [name].'],
    ['李伟', 'They call me 李伟.', 'They call me [name].'],
    [
      'Will Young',
      'I will hire young people, said Will.',
      'I will hire young people, said [name].',
    ],
    ['An So', 'So I sent an email to An So.', 'So I sent an email to [name].'],
    ['Jose Nunez', 'Then José fixed it with Núñez.', 'Then [name] fixed it with [name].'],
    ['Lukasz Soren', 'Then Łukasz met Søren.', 'Then [name] met [name].'],
    ['Minh Le', 'Then Le fixed it. Le was quick.', 'Then [name] fixed it. [name] was quick.'],
    ['Minh Le', 'I read le monde, and Le left.', 'I read le monde, and [name] left.'],
    ['Wren-Yui Quill', 'then yui left with wrenyui', 'then [name] left with [name]'],
    ['An So', 'So I sent it, and An said yes.', 'So I sent it, and [name] said yes.'],
    ['Mei-Ling Tan', 'Then Mei Ling and mei left.', 'Then [name] and [name] left.'],
    ["Sean O'Hare", 'Then O’Hare left.', 'Then [name] left.'],
    ['  ', 'Nothing changes here.', 'Nothing changes here.'],
    ['J. (Jo) Smith*', 'Then Smith and Jo left.', 'Then [name] and [name] left.'],
  ])('removes %s from "%s"', (ownName, given, left) => {
    expect(redact(given, { ownName })).toBe(left);
  });

  it('leaves nothing for the backend to find, which is not told the name', () => {
    for (const sentence of ['Then Bronagh and Will left.', 'Quill, Mark and May left.']) {
      const page = redact(sentence, { ownName: 'Bronagh Quill' });
      expect(redact(page)).toBe(page);
    }
  });

  it('does not find the name inside another word', () => {
    expect(redact('Marketing and remarks', { ownName: 'Mark' })).toBe('Marketing and remarks');
  });
});
