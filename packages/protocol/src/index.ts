import { z } from "zod";

export const statusSchema = z.object({
  version: z.literal(1),
  service: z.literal("pikka-daemon"),
  status: z.literal("online"),
});

export type Status = z.infer<typeof statusSchema>;
