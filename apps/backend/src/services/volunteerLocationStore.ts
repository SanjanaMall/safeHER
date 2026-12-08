import { VolunteerLocationModel } from "../models";
import { isDbConnected } from "../db/connection";

export interface VolunteerLoc {
  userId: string;
  name: string;
  phone: string;
  latitude: number;
  longitude: number;
  updatedAt: Date;
}

export interface NearbyVolunteer extends VolunteerLoc {
  distanceKm: number;
}

const memoryLocs = new Map<string, VolunteerLoc>();

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function saveVolunteerLocation(loc: Omit<VolunteerLoc, "updatedAt">): Promise<void> {
  const record: VolunteerLoc = { ...loc, updatedAt: new Date() };
  memoryLocs.set(loc.userId, record);
  if (isDbConnected()) {
    try {
      await VolunteerLocationModel.findOneAndUpdate(
        { userId: loc.userId },
        {
          $set: {
            name: loc.name,
            phone: loc.phone,
            location: { type: "Point", coordinates: [loc.longitude, loc.latitude] },
            updatedAt: record.updatedAt,
          },
        },
        { upsert: true, new: true }
      );
    } catch {
      // memory copy remains
    }
  }
}

export async function findVolunteersNear(
  latitude: number,
  longitude: number,
  radiusKm: number,
  options: { maxAgeMin: number; limit: number }
): Promise<NearbyVolunteer[]> {
  const cutoff = new Date(Date.now() - options.maxAgeMin * 60_000);
  const results = new Map<string, NearbyVolunteer>();

  if (isDbConnected()) {
    try {
      const filter: any = {
        updatedAt: { $gte: cutoff },
        location: {
          $near: {
            $geometry: { type: "Point", coordinates: [longitude, latitude] },
            $maxDistance: radiusKm * 1000,
          },
        },
      };
      const docs = await VolunteerLocationModel.find(filter).limit(options.limit).lean();
      for (const d of docs as any[]) {
        const [lng, lat] = d.location.coordinates;
        results.set(d.userId, {
          userId: d.userId,
          name: d.name,
          phone: d.phone,
          latitude: lat,
          longitude: lng,
          updatedAt: new Date(d.updatedAt),
          distanceKm: haversineKm(latitude, longitude, lat, lng),
        });
      }
    } catch {
      // fall through to memory
    }
  }

  for (const v of memoryLocs.values()) {
    if (results.has(v.userId) || v.updatedAt < cutoff) continue;
    const distanceKm = haversineKm(latitude, longitude, v.latitude, v.longitude);
    if (distanceKm <= radiusKm) results.set(v.userId, { ...v, distanceKm });
  }

  return Array.from(results.values())
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, options.limit);
}
