import { describe, expect, it } from "vitest";
import { buildHotelPayload, EMPTY_HOTEL_FORM, hotelToForm } from "@/lib/admin-forms";
import { hotelMapLink } from "@/lib/hotels";

const form = (o: Partial<typeof EMPTY_HOTEL_FORM> = {}) => ({ ...EMPTY_HOTEL_FORM, name: "Seaside Inn", ...o });

describe("buildHotelPayload", () => {
  it("trims, blanks become null, numbers parse", () => {
    const { payload, errors } = buildHotelPayload(
      form({ name: "  Seaside Inn ", address: " ", mapUrl: "https://maps.app.goo.gl/x", latitude: "12.79", longitude: "80.24" }),
    );
    expect(errors).toEqual({});
    expect(payload).toEqual({ name: "Seaside Inn", address: null, mapUrl: "https://maps.app.goo.gl/x", latitude: 12.79, longitude: 80.24, phone: null, venueTravel: null, venueDirectionsUrl: null });
  });

  it("accepts a pasted 'lat, lng' pair in the latitude box", () => {
    expect(buildHotelPayload(form({ latitude: "12.7924, 80.2408" })).payload).toMatchObject({ latitude: 12.7924, longitude: 80.2408 });
  });

  it("reports missing name, bad link and half or out-of-range coordinates", () => {
    expect(buildHotelPayload(form({ name: " " })).errors).toEqual({ name: "Name is required" });
    expect(buildHotelPayload(form({ mapUrl: "maps.google.com" })).errors).toHaveProperty("mapUrl");
    expect(buildHotelPayload(form({ venueDirectionsUrl: "maps.app.goo.gl/x" })).errors).toHaveProperty("venueDirectionsUrl");
    expect(buildHotelPayload(form({ latitude: "12" })).errors).toHaveProperty("longitude");
    expect(buildHotelPayload(form({ latitude: "95", longitude: "80" })).errors).toHaveProperty("latitude");
    expect(buildHotelPayload(form({ latitude: "abc", longitude: "80" })).payload).toBeNull();
  });

  it("round-trips an existing hotel", () => {
    const h = { id: "1", name: "A", address: "B", mapUrl: null, latitude: 1.5, longitude: -2, phone: null, venueTravel: "3 km away", venueDirectionsUrl: "https://maps.app.goo.gl/d" };
    expect(buildHotelPayload(hotelToForm(h)).payload).toEqual({
      name: "A",
      address: "B",
      mapUrl: null,
      latitude: 1.5,
      longitude: -2,
      phone: null,
      venueTravel: "3 km away",
      venueDirectionsUrl: "https://maps.app.goo.gl/d",
    });
  });
});

describe("hotelMapLink", () => {
  const base = { name: "Seaside Inn", address: null, mapUrl: null, latitude: null, longitude: null };
  it("prefers the admin's link, then coordinates, then name + address", () => {
    expect(hotelMapLink({ ...base, mapUrl: "https://maps.app.goo.gl/x", latitude: 1, longitude: 2 })).toBe("https://maps.app.goo.gl/x");
    expect(hotelMapLink({ ...base, latitude: 12.79, longitude: 80.24 })).toBe("https://www.google.com/maps/search/?api=1&query=12.79,80.24");
    expect(hotelMapLink({ ...base, address: "1 Beach Rd" })).toBe(
      "https://www.google.com/maps/search/?api=1&query=Seaside%20Inn%2C%201%20Beach%20Rd",
    );
    expect(hotelMapLink(base)).toBeNull();
  });
});
