import type { Hotel } from "./types";

/** Link to open the hotel in Google Maps: the admin's link if set, else a search for its coordinates or name + address. */
export function hotelMapLink(h: Pick<Hotel, "name" | "address" | "mapUrl" | "latitude" | "longitude">): string | null {
  if (h.mapUrl) return h.mapUrl;
  if (h.latitude != null && h.longitude != null) {
    return `https://www.google.com/maps/search/?api=1&query=${h.latitude},${h.longitude}`;
  }
  if (h.address) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${h.name}, ${h.address}`)}`;
  return null;
}
