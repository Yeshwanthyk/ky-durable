// Shared by the canned Executor result and the option-grounding check.
export const MOCK_CALENDAR = {
  pendingInvites: [
    {
      id: "inv-maya",
      from: "Maya Chen-Whitfield <maya@acme.io>",
      subject: "30m catch-up this week",
      durationMin: 30,
      note: "Wants 30 minutes this week to align on Q1 roadmap"
    }
  ],
  events: [
    { id: "ev-1", day: "Tue 1 Dec", start: "11:00", end: "12:00", title: "Weekly sync", fixed: true, attendees: 5 },
    { id: "ev-2", day: "Thu 3 Dec", start: "15:00", end: "15:30", title: "Design review", fixed: false, attendees: 4 },
    { id: "ev-3", day: "Thu 3 Dec", start: "15:00", end: "16:00", title: "Dentist appointment", fixed: true, attendees: 1 }
  ],
  freeSlots: [
    { day: "Tue 1 Dec", time: "10:00", allFreeForDesignReview: false },
    { day: "Wed 2 Dec", time: "14:30", allFreeForDesignReview: false },
    { day: "Thu 3 Dec", time: "09:30", allFreeForDesignReview: false },
    { day: "Thu 3 Dec", time: "16:00", allFreeForDesignReview: true },
    { day: "Fri 4 Dec", time: "10:00", allFreeForDesignReview: true }
  ]
};
