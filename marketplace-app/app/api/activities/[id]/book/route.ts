import { prisma } from "@/lib/prisma";
import { cacheIncr } from "@/lib/redis";
import { auth } from "@/auth";
import { isValidStartTime } from "@/lib/booking-utils";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await auth();

  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { bookingDate, startTime } = await req.json();

  if (!bookingDate || !startTime) {
    return Response.json(
      { error: "Missing required bookingDate or startTime" },
      { status: 400 }
    );
  }

  const date = new Date(bookingDate);

  if (isNaN(date.getTime())) {
    return Response.json(
      { error: "Invalid bookingDate format" },
      { status: 400 }
    );
  }

  if (!isValidStartTime(startTime)) {
      return Response.json({ error: "Invalid startTime format" }, { status: 400 });
  }
  
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  if (date < today) {
    return Response.json(
      { error: "Booking date must be in the future" },
      { status: 400 }
    );
  }

  const { id } = await context.params;

  const activity = await prisma.activity.update({
    where: { id: Number(id) },
    data: {
      bookingCount: {
        increment: 1,
      },
    },
  });

  await prisma.booking.create({
    data: {
      userId: session.user.id,
      activityId: Number(id),
      bookingDate: date,
      startTime,
    },
  });

  // cache invalidation
  await cacheIncr("activities:version");

  return Response.json(activity);
}