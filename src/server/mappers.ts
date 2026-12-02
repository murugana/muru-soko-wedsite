/** Row → API type mappers. */
import type { BroadcastNotification, GuestProfile, GuestRecord, Hotel, WeddingEvent } from "@/lib/types";
import type { EventRow, GuestRow, HotelRow, NotificationRow } from "./db/schema";

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export function toHotel(h: HotelRow): Hotel {
  return {
    id: h.id,
    name: h.name,
    address: h.address,
    mapUrl: h.mapUrl,
    latitude: h.latitude,
    longitude: h.longitude,
    phone: h.phone,
  };
}

export function toGuestProfile(g: GuestRow, hotel: HotelRow | null = null): GuestProfile {
  return {
    id: g.id,
    firstName: g.firstName,
    lastName: g.lastName,
    role: g.role,
    tags: g.tags ?? [],
    accommodation: {
      hotelName: g.hotelName,
      hotel: hotel ? toHotel(hotel) : null,
      stayingOnProperty: g.stayingOnProperty,
      roomNumber: g.roomNumber,
      roommates: g.roommates,
      checkIn: g.checkIn,
      checkOut: g.checkOut,
      notes: g.accommodationNotes,
    },
  };
}

export function toGuestRecord(g: GuestRow, pushSubscriptions = 0, hotel: HotelRow | null = null): GuestRecord {
  return {
    ...toGuestProfile(g, hotel),
    phone: g.phone,
    createdAt: g.createdAt.toISOString(),
    lastLoginAt: iso(g.lastLoginAt),
    pushSubscriptions,
  };
}

export function toWeddingEvent(e: EventRow): WeddingEvent {
  return {
    id: e.id,
    slug: e.slug,
    title: e.title,
    description: e.description,
    category: e.category,
    venueName: e.venueName,
    venueAddress: e.venueAddress,
    mapUrl: e.mapUrl,
    onProperty: e.onProperty,
    startsAt: e.startsAt.toISOString(),
    endsAt: iso(e.endsAt),
    dressCode: e.dressCode,
    audience: e.audience ?? [],
    reminderMinutesBefore: e.reminderMinutesBefore,
    reminderSentAt: iso(e.reminderSentAt),
    published: e.published,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}

export function toNotification(n: NotificationRow): BroadcastNotification {
  return {
    id: n.id,
    title: n.title,
    body: n.body,
    url: n.url,
    kind: n.kind,
    eventId: n.eventId,
    sentAt: n.sentAt.toISOString(),
    recipients: n.recipients,
  };
}
