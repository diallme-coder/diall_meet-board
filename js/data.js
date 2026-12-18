/* SAMPLE DATA — placeholder content for the preview.
   Replace each export with an API call once the backend exists (see README). */
window.SSC_DATA = {
  tutors: [
    { id: "t1", name: "Amara Okafor", subjects: ["Math", "Calculus", "Statistics"], levels: ["High school", "College"], rate: 35, rating: 4.9, reviews: 128, languages: ["English", "French"], available: "Today", bio: "Former AP Calculus teacher. Patient, visual explanations and lots of practice problems." },
    { id: "t2", name: "Daniel Kim", subjects: ["Computer Science", "Python", "Cybersecurity"], levels: ["High school", "College"], rate: 45, rating: 4.8, reviews: 96, languages: ["English", "Korean"], available: "Today", bio: "Security engineer who loves teaching networking, Python and CompTIA prep." },
    { id: "t3", name: "Fatoumata Bah", subjects: ["French", "English", "Writing"], levels: ["Middle school", "High school", "College"], rate: 25, rating: 5.0, reviews: 61, languages: ["French", "English", "Pular"], available: "Tomorrow", bio: "Language coach for French and English learners, from grammar basics to essays." },
    { id: "t4", name: "Marcus Reed", subjects: ["Physics", "Math"], levels: ["High school", "College"], rate: 40, rating: 4.7, reviews: 74, languages: ["English"], available: "This week", bio: "Physics PhD student. Breaks hard problems into small, clear steps." },
    { id: "t5", name: "Lucía Fernández", subjects: ["Chemistry", "Biology"], levels: ["Middle school", "High school"], rate: 30, rating: 4.9, reviews: 112, languages: ["English", "Spanish"], available: "Today", bio: "Science teacher who makes labs and reactions make sense." },
    { id: "t6", name: "Ibrahim Diallo", subjects: ["Accounting", "Economics", "Math"], levels: ["College", "Professional"], rate: 50, rating: 4.8, reviews: 53, languages: ["English", "French"], available: "This week", bio: "CPA. Helps with financial accounting, tax basics and business math." },
    { id: "t7", name: "Grace Chen", subjects: ["English", "Writing", "History"], levels: ["Elementary", "Middle school", "High school"], rate: 28, rating: 4.9, reviews: 140, languages: ["English", "Mandarin"], available: "Tomorrow", bio: "Reading and writing specialist. Builds confidence with essays and research papers." },
    { id: "t8", name: "Samuel Mensah", subjects: ["Math", "Algebra", "Geometry"], levels: ["Elementary", "Middle school", "High school"], rate: 22, rating: 4.6, reviews: 38, languages: ["English"], available: "Today", bio: "Makes algebra click with games, real-life examples and step-by-step practice." },
    { id: "t9", name: "Priya Nair", subjects: ["Public Speaking", "Presentations", "Business"], levels: ["College", "Professional"], rate: 60, rating: 5.0, reviews: 47, languages: ["English", "Hindi"], available: "This week", bio: "Presentation coach for students and professionals. Slides, delivery and Q&A." }
  ],

  student: {
    stats: [["3", "Sessions this week"], ["4", "Assignments due"], ["11.5 h", "Study time this month"], ["88%", "Average score"]],
    sessions: [
      { title: "Calculus: derivatives review", with: "Amara Okafor", when: "Today, 4:00 PM", room: "cal-derv-rev" },
      { title: "Python loops and functions", with: "Daniel Kim", when: "Tomorrow, 6:30 PM", room: "pyt-loop-fun" },
      { title: "French essay feedback", with: "Fatoumata Bah", when: "Fri, 3:00 PM", room: "fre-essa-fdb" }
    ],
    assignments: [
      { title: "Problem set 7: chain rule", course: "Calculus I", due: "Due tomorrow", status: "warn" },
      { title: "Lab report: titration", course: "Chemistry", due: "Due Fri", status: "" },
      { title: "Network scanning worksheet", course: "CYBR 450", due: "Submitted", status: "ok" },
      { title: "Essay draft: La Francophonie", course: "French II", due: "Overdue", status: "bad" }
    ],
    progress: [["Calculus", 72], ["Chemistry", 85], ["Cybersecurity", 91], ["French", 64]]
  },

  tutor: {
    stats: [["5", "Sessions today"], ["3", "New requests"], ["24", "Active students"], ["$1,240", "Earned this month"]],
    schedule: [
      { time: "10:00 AM", student: "Jordan P.", topic: "Algebra II: quadratics", room: "alg-quad-jpp" },
      { time: "1:30 PM", student: "Mia T.", topic: "SAT math practice", room: "sat-math-mia" },
      { time: "4:00 PM", student: "Mahmoud D.", topic: "Calculus: derivatives review", room: "cal-derv-rev" }
    ],
    requests: [
      { id: "r1", student: "Chris L.", topic: "Statistics: hypothesis testing", when: "Thu, 5:00 PM" },
      { id: "r2", student: "Ana R.", topic: "Calculus: limits", when: "Fri, 11:00 AM" },
      { id: "r3", student: "Ben O.", topic: "Geometry proofs", when: "Sat, 2:00 PM" }
    ],
    students: [["Jordan P.", "Algebra II", 78], ["Mia T.", "SAT Math", 84], ["Mahmoud D.", "Calculus", 72], ["Sara K.", "Statistics", 90]]
  },

  professional: {
    stats: [["4", "Meetings this week"], ["6", "Presentation decks"], ["9", "Recordings"], ["3", "Team rooms"]],
    meetings: [
      { title: "Client onboarding walkthrough", when: "Today, 2:00 PM", people: 6, room: "cli-onbd-wlk" },
      { title: "Quarterly training: phishing awareness", when: "Wed, 10:00 AM", people: 24, room: "qtr-phis-awr" },
      { title: "Product demo rehearsal", when: "Thu, 3:30 PM", people: 3, room: "prd-demo-reh" }
    ],
    decks: [["Security awareness 2027.pdf", "Updated 2 days ago"], ["Onboarding overview.pdf", "Updated last week"], ["Q4 results.pdf", "Updated Dec 1"]],
    rooms: [["Training room", "Always-on room for workshops", "trn-room-all"], ["Client room", "Guests wait until you let them in", "cli-room-gst"], ["Team stand-up", "Daily 9:00 AM", "tea-stnd-upd"]]
  },

  admin: {
    stats: [["2,481", "Registered users"], ["37", "Live rooms now"], ["6", "Tutors awaiting verification"], ["2", "Open safety reports"]],
    users: [
      { name: "Amara Okafor", email: "amara.o@example.edu", role: "Tutor", status: "Active", mfa: true },
      { name: "Jordan Park", email: "jordan.p@example.edu", role: "Student", status: "Active", mfa: false },
      { name: "Priya Nair", email: "priya@example.com", role: "Professional", status: "Active", mfa: true },
      { name: "Ben Ortiz", email: "ben.o@example.edu", role: "Student", status: "Suspended", mfa: false },
      { name: "Grace Chen", email: "grace.c@example.edu", role: "Tutor", status: "Active", mfa: true },
      { name: "Sam Admin", email: "admin@example.edu", role: "Administrator", status: "Active", mfa: true }
    ],
    verification: [
      { id: "v1", name: "Kofi Asante", subjects: "Physics, Math", docs: "ID, degree, background check" },
      { id: "v2", name: "Elena Petrova", subjects: "Russian, Literature", docs: "ID, teaching license" },
      { id: "v3", name: "Tomás Silva", subjects: "Spanish", docs: "ID (background check pending)" }
    ],
    reports: [
      { what: "Inappropriate chat message", where: "Room hst-alg-102", when: "35 min ago", severity: "bad" },
      { what: "Uninvited guest joined", where: "Room sat-prep-007", when: "2 h ago", severity: "warn" }
    ],
    security: [
      ["Require multi-factor sign-in for tutors and admins", true],
      ["Waiting room on by default for new meetings", true],
      ["Ask everyone for consent before recording", true],
      ["Delete chat and files 30 days after a meeting", true],
      ["Allow guests without an account", false]
    ]
  }
};
