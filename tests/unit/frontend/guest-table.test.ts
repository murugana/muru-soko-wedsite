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
  partyAdults: null,
  partyKids: null,
  accommodation: { hotelName: "Sea Breeze", stayingOnProperty: false, roomNumber: "214", roommates: null, checkIn: "2026-12-08", checkOut: null, extraBed: true, notes: null },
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
          extraBed: "yes",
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
      extraBed: true,
      stayingOnProperty: false,
      checkIn: "2026-12-08",
      arrivalFlight: "ek 544",
      arrivalAt: "2026-12-08T03:35",
    });
  });

  it("'-' clears, invalid values are sent as typed (the server reports them), blank rows are skipped", () => {
    expect(rowToUpsert(row({ lastName: "B", phone: "1234", roomNumber: "-", partyAdults: "two", extraBed: "maybe" }))).toEqual({
      lastName: "B",
      phone: "1234",
      roomNumber: null,
      partyAdults: "two",
      extraBed: "maybe",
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
      extraBed: "yes",
      partyAdults: "3", // known only by its size (3): shown as 3 adults, 0 kids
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
    r.cells = { ...r.cells, lastName: "Raman-Iyer", roomNumber: "", invitations: "mehendi,marriage", extraBed: "no", checkOut: "2026-12-11" };
    expect(rowToUpsert(r)).toEqual({ id: "g1", lastName: "Raman-Iyer", roomNumber: null, extraBed: false, checkOut: "2026-12-11" });
  });
});

describe("normalizeCell", () => {
  it("tidies yes/no, role, invitations and landing times", () => {
    expect(normalizeCell("extraBed", " Y ")).toBe("yes");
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
    const text = [["Last name", "hotel_name", "extraBed", "tags", "arrivalAt"].join(T), ["Raman", "Sea Breeze, Kovalam", "yes", "mehendi; all", "2026-12-08 03:35"].join(T)].join("\r\n");
    const res = pasteIntoRows([emptyRow()], text, { row: 0, field: "notes" })!;
    expect(res.usedHeader).toBe(true);
    expect(res.filledRows).toBe(1);
    expect(res.rows[0].cells).toMatchObject({ lastName: "Raman", hotelName: "Sea Breeze, Kovalam", extraBed: "yes", invitations: "mehendi, all", arrivalAt: "2026-12-08T03:35", notes: "" });
  });

  it("columns past the last one are counted and left out; quoted cells are unquoted", () => {
    const res = pasteIntoRows([emptyRow()], `"EK ""544"""${T}2026-12-08 03:35${T}no${T}y${T}first${T}yes${T}Anu Rao${T}extra${T}more`, { row: 0, field: "arrivalFlight" })!;
    expect(res.droppedColumns).toBe(2);
    expect(res.rows[0].cells).toMatchObject({ arrivalFlight: 'EK "544"', arrivalAt: "2026-12-08T03:35", arrivalSelfArranged: "no", kid: "yes", floorNeed: "first", separateBeds: "yes", roomsWith: "Anu Rao" });
  });

  it("pasting into a loaded guest's row keeps its id (so it becomes an update)", () => {
    const loaded = guestToRow(asha, "Asia/Kolkata");
    const res = pasteIntoRows([loaded], `301${T}Anu`, { row: 0, field: "roomNumber" })!;
    expect(res.rows[0].id).toBe("g1");
    expect(rowToUpsert(res.rows[0])).toEqual({ id: "g1", roomNumber: "301", roommates: "Anu" });
  });
});
