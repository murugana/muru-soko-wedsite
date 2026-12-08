import { emptyRow, guestToRow, isBlankRow, normalizeCell, pasteIntoRows, rowToUpsert, rowsToUpsert, TABLE_FIELDS, type GuestTableRow } from "@/lib/guest-table";
import { GUEST_TSV_HEADER } from "@/lib/guest-tsv";
import type { GuestRecord } from "@/lib/types";

const T = "\t";
const row = (cells: Partial<GuestTableRow["cells"]>): GuestTableRow => {
  const r = emptyRow();
  return { ...r, cells: { ...r.cells, ...cells } };
};

const asha: GuestRecord = {
  id: "g1",
  firstName: "Asha",
  lastName: "Raman",
  role: "guest",
  invitations: ["mehendi", "marriage"],
  partyName: "The Ramans",
  partySize: 3,
  partyAdults: 3,
  partyKids: 0,
  separateBeds: true,
  accommodation: { hotelName: "Sea Breeze", stayingOnProperty: false, room: "214", checkIn: "2026-12-08", checkOut: null, notes: null },
  arrival: { flightNumber: "EK 544", arrivalAt: "2026-12-07T21:35:00.000Z", updatedAt: null },
  arrivalSelfArranged: false,
  phone: "+919840012345",
  createdAt: "2026-11-01T00:00:00Z",
  lastLoginAt: null,
  pushSubscriptions: 0,
};

describe("table columns", () => {
  it("follow the spreadsheet header order", () => {
    expect(TABLE_FIELDS.join(T)).toBe(GUEST_TSV_HEADER);
  });
});

describe("rowToUpsert (new rows)", () => {
  it("sends only filled cells, converted like spreadsheet cells", () => {
    expect(
      rowToUpsert(
        row({
          firstName: " Asha ",
          lastName: "Raman",
          phone: "+91 98400 12345",
          role: "admin",
          invitations: "mehendi, Marriage",
          partyAdults: "3",
          separateBeds: "yes",
          stayingOnProperty: "no",
          checkIn: "2026-12-08",
          arrivalFlight: "ek 544",
          arrivalAt: "2026-12-08T03:35",
        }),
      ),
    ).toEqual({
      firstName: "Asha",
      lastName: "Raman",
      phone: "+91 98400 12345",
      role: "admin",
      invitations: ["mehendi", "marriage"],
      partyAdults: 3,
      separateBeds: true,
      stayingOnProperty: false,
      checkIn: "2026-12-08",
      arrivalFlight: "ek 544",
      arrivalAt: "2026-12-08T03:35",
    });
  });

  it("'-' clears, invalid values are sent as typed (the server reports them), blank rows are skipped", () => {
    expect(rowToUpsert(row({ lastName: "B", phone: "1234", room: "-", partyAdults: "two", separateBeds: "maybe" }))).toEqual({
      lastName: "B",
      phone: "1234",
      room: null,
      partyAdults: "two",
      separateBeds: "maybe",
    });
    expect(rowToUpsert(row({ notes: "   " }))).toBeNull();
    expect(isBlankRow(row({}))).toBe(true);
  });

  it("rowsToUpsert keeps the table position of each sent row", () => {
    const { guests, rowIndexes } = rowsToUpsert([row({}), row({ lastName: "A", phone: "1111" }), row({}), row({ lastName: "B", phone: "2222" })]);
    expect(guests).toEqual([
      { lastName: "A", phone: "1111" },
      { lastName: "B", phone: "2222" },
    ]);
    expect(rowIndexes).toEqual([1, 3]);
  });
});

describe("guestToRow + rowToUpsert (loaded guests)", () => {
  it("no 'people in party' column; changing kids sends adults too (the size is their sum)", () => {
    expect(TABLE_FIELDS).not.toContain("partySize");
    const r = guestToRow(asha, "Asia/Kolkata");
    r.cells = { ...r.cells, partyKids: "1" };
    expect(rowToUpsert(r)).toEqual({ id: "g1", partyAdults: 3, partyKids: 1 });
  });

  it("shows the guest's values (landing time in IST) and sends only the id when nothing changed", () => {
    const r = guestToRow(asha, "Asia/Kolkata");
    expect(r.cells).toMatchObject({
      invitations: "mehendi, marriage",
      stayingOnProperty: "no",
      separateBeds: "yes",
      room: "214",
      partyAdults: "3",
      partyKids: "0",
      arrivalFlight: "EK 544",
      arrivalAt: "2026-12-08T03:05",
      arrivalSelfArranged: "no",
      checkOut: "",
    });
    expect(rowToUpsert(r)).toEqual({ id: "g1" });
  });

  it("sends id + changed cells; an emptied cell clears; invitation spacing alone is no change", () => {
    const r = guestToRow(asha, "Asia/Kolkata");
    r.cells = { ...r.cells, lastName: "Raman-Iyer", room: "", invitations: "mehendi,marriage", separateBeds: "no", checkOut: "2026-12-11" };
    expect(rowToUpsert(r)).toEqual({ id: "g1", lastName: "Raman-Iyer", room: null, separateBeds: false, checkOut: "2026-12-11" });
  });
});

describe("profile answers (staying / events / transport)", () => {
  it("shows events as slugs ('none' = none of them, empty = not answered) and sends changes", () => {
    const slug = (id: string) => ({ e1: "wedding", e2: "reception" })[id];
    const answered = guestToRow({ ...asha, attendingEventIds: ["e1", "e2"], needsTransport: true, noHotel: false }, "Asia/Kolkata", undefined, slug);
    expect(answered.cells).toMatchObject({ attending: "wedding, reception", needsTransport: "yes", noHotel: "no" });
    expect(rowToUpsert(answered)).toEqual({ id: "g1" });
    expect(guestToRow({ ...asha, attendingEventIds: [] }, "Asia/Kolkata").cells.attending).toBe("none");
    const blank = guestToRow({ ...asha, attendingEventIds: null, needsTransport: null }, "Asia/Kolkata");
    expect(blank.cells).toMatchObject({ attending: "", needsTransport: "" });
    blank.cells = { ...blank.cells, attending: "Wedding;reception", needsTransport: "no" };
    expect(rowToUpsert(blank)).toEqual({ id: "g1", attending: ["wedding", "reception"], needsTransport: false });
    answered.cells = { ...answered.cells, attending: "none" };
    expect(rowToUpsert(answered)).toEqual({ id: "g1", attending: [] });
  });
});

describe("normalizeCell", () => {
  it("tidies yes/no, role, invitations and landing times", () => {
    expect(normalizeCell("separateBeds", " Y ")).toBe("yes");
    expect(normalizeCell("stayingOnProperty", "FALSE")).toBe("no");
    expect(normalizeCell("arrivalSelfArranged", "maybe")).toBe("maybe");
    expect(normalizeCell("role", "Admin")).toBe("admin");
    expect(normalizeCell("invitations", "Mehendi; marriage ,all")).toBe("mehendi, marriage, all");
    expect(normalizeCell("invitations", "-")).toBe("-");
    expect(normalizeCell("arrivalAt", "2026-12-08 03:35")).toBe("2026-12-08T03:35");
    expect(normalizeCell("arrivalAt", "2026-12-08T03:35:00+05:30")).toBe("2026-12-08T03:35:00+05:30");
    expect(normalizeCell("hotelName", "  Sea Breeze, Kovalam ")).toBe("Sea Breeze, Kovalam");
  });
});

describe("pasteIntoRows", () => {
  it("a single value is left to the browser", () => {
    expect(pasteIntoRows([emptyRow()], "Asha", { row: 0, field: "firstName" })).toBeNull();
    expect(pasteIntoRows([emptyRow()], "Asha\n", { row: 0, field: "firstName" })).toBeNull();
  });

  it("fills from the cell it is pasted into, adding rows as needed", () => {
    const rows = [row({ firstName: "Keep" }), emptyRow()];
    const res = pasteIntoRows(rows, `Raman${T}+91 1234${T}Admin\nIyer${T}5678${T}\nKumar${T}9999${T}guest\n`, { row: 1, field: "lastName" })!;
    expect(res.filledRows).toBe(3);
    expect(res.usedHeader).toBe(false);
    expect(res.rows).toHaveLength(4);
    expect(res.rows[0].cells.firstName).toBe("Keep");
    expect(res.rows.slice(1).map((r) => [r.cells.lastName, r.cells.phone, r.cells.role])).toEqual([
      ["Raman", "+91 1234", "admin"],
      ["Iyer", "5678", ""],
      ["Kumar", "9999", "guest"],
    ]);
    // Rows are new objects; the input is untouched.
    expect(rows[1].cells.lastName).toBe("");
  });

  it("a header row maps columns by name (any order); commas stay inside cells", () => {
    const text = [["Last name", "hotel_name", "separate_beds", "tags", "arrivalAt"].join(T), ["Raman", "Sea Breeze, Kovalam", "yes", "mehendi; all", "2026-12-08 03:35"].join(T)].join("\r\n");
    const res = pasteIntoRows([emptyRow()], text, { row: 0, field: "notes" })!;
    expect(res.usedHeader).toBe(true);
    expect(res.filledRows).toBe(1);
    expect(res.rows[0].cells).toMatchObject({ lastName: "Raman", hotelName: "Sea Breeze, Kovalam", separateBeds: "yes", invitations: "mehendi, all", arrivalAt: "2026-12-08T03:35", notes: "" });
  });

  it("columns past the last one are counted and left out; quoted cells are unquoted", () => {
    const res = pasteIntoRows([emptyRow()], `"EK ""544"""${T}2026-12-08 03:35${T}no${T}y${T}first${T}yes${T}Anu Rao${T}no${T}wedding${T}yes${T}yes${T}2026-12-11 07:00${T}EK 545${T}2026-12-11 10:15:00${T}extra${T}more`, { row: 0, field: "arrivalFlight" })!;
    expect(res.droppedColumns).toBe(2);
    expect(res.rows[0].cells).toMatchObject({ arrivalFlight: 'EK "544"', arrivalAt: "2026-12-08T03:35", arrivalSelfArranged: "no", kid: "yes", floorNeed: "first", separateBeds: "yes", roomsWith: "Anu Rao", noHotel: "no", attending: "wedding", needsTransport: "yes", needsReturnTransport: "yes", leaveAt: "2026-12-11T07:00", departureFlight: "EK 545", departureAt: "2026-12-11T10:15" });
  });

  it("pasting into a loaded guest's row keeps its id (so it becomes an update)", () => {
    const loaded = guestToRow(asha, "Asia/Kolkata");
    const res = pasteIntoRows([loaded], `7${T}2026-12-09`, { row: 0, field: "room" })!;
    expect(res.rows[0].id).toBe("g1");
    expect(rowToUpsert(res.rows[0])).toEqual({ id: "g1", room: "7", checkIn: "2026-12-09" });
  });
});
