import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

export async function GET() {
  const settings = db.getSettings();
  return NextResponse.json({ settings });
}

export async function PUT(req: NextRequest) {
  const patch = await req.json();
  const updated = db.updateSettings(patch);
  return NextResponse.json({ settings: updated });
}
