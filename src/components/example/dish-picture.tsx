import Image from "next/image";
import { Utensils } from "lucide-react";
import type { Dish } from "@/lib/domain";
import { dishPhotography } from "@/lib/dish-photography";

/** The photo of a dish, or a plain tile. A photo of another dish would be a promise the menu does not keep. */
export function DishPicture({ dish, sizes }: { dish?: Pick<Dish, "id">; sizes: string }) {
  const photo = dish ? dishPhotography(dish.id) : undefined;
  return photo
    ? <Image src={photo.src} alt={photo.alt} width={512} height={512} sizes={sizes} />
    : <span className="dish-without-photo" aria-hidden="true"><Utensils size={34} strokeWidth={1.25} /></span>;
}
