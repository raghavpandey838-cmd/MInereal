/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { BlockType } from './types';
import { VoxelWorld } from './world';
import { sounds } from './audio';

export interface StructureBlock {
  dx: number;
  dy: number;
  dz: number;
  type: BlockType;
}

export interface StructureTemplate {
  id: string;
  name: string;
  description: string;
  icon: string;
  width: number;
  height: number;
  depth: number;
  generate: () => StructureBlock[];
}

export const STRUCTURES: StructureTemplate[] = [
  {
    id: 'real_modern_megacity',
    name: '🏙️ Real Modern Megacity',
    description: 'Realistic modern metropolis with dual high-rise skyscrapers, asphalt grand avenue, pedestrian crosswalks, glowing streetlamps, central plaza fountain, park trees, and parked sports car.',
    icon: '🏙️',
    width: 32,
    height: 24,
    depth: 32,
    generate: () => {
      const blocks: StructureBlock[] = [];
      const W = 32;
      const D = 32;

      // Helper to push block
      const add = (dx: number, dy: number, dz: number, type: BlockType) => {
        blocks.push({ dx, dy, dz, type });
      };

      // 1. Foundation Ground Layer (dy = 0)
      for (let x = 0; x < W; x++) {
        for (let z = 0; z < D; z++) {
          const isMainAvenue = x >= 11 && x <= 19;
          const isCrossStreet = z >= 13 && z <= 17;

          if (isMainAvenue || isCrossStreet) {
            // Road Surface
            const isCenterDash =
              (x === 15 && isMainAvenue && !isCrossStreet && (z % 4 === 1 || z % 4 === 2)) ||
              (z === 15 && isCrossStreet && !isMainAvenue && (x % 4 === 1 || x % 4 === 2));

            // Pedestrian Zebra Crosswalks near intersections
            const isZebraNorth = (z === 11 || z === 12) && isMainAvenue && x % 2 === 1;
            const isZebraSouth = (z === 18 || z === 19) && isMainAvenue && x % 2 === 1;
            const isZebraWest = (x === 9 || x === 10) && isCrossStreet && z % 2 === 1;
            const isZebraEast = (x === 20 || x === 21) && isCrossStreet && z % 2 === 1;

            if (isCenterDash || isZebraNorth || isZebraSouth || isZebraWest || isZebraEast) {
              add(x, 0, z, BlockType.WHITE_CONCRETE);
            } else {
              add(x, 0, z, BlockType.BLACK_CONCRETE);
            }
          } else {
            // Raised Sidewalks and Building Plazas
            const isCurb =
              x === 10 || x === 20 || z === 12 || z === 18;
            if (isCurb) {
              add(x, 0, z, BlockType.STONE_BRICKS);
            } else {
              add(x, 0, z, BlockType.SMOOTH_STONE);
            }
          }
        }
      }

      // 2. Modern Streetlamps with warm glowing Lanterns
      const lampSpots = [
        { x: 10, z: 4 },
        { x: 20, z: 4 },
        { x: 10, z: 10 },
        { x: 20, z: 10 },
        { x: 10, z: 20 },
        { x: 20, z: 20 },
        { x: 10, z: 27 },
        { x: 20, z: 27 },
      ];
      for (const lamp of lampSpots) {
        // Vertical post
        for (let y = 1; y <= 3; y++) {
          add(lamp.x, y, lamp.z, BlockType.STONE_BRICKS);
        }
        add(lamp.x, 4, lamp.z, BlockType.IRON_BLOCK);
        // Overhanging arm pointing toward street
        const armDir = lamp.x === 10 ? 1 : -1;
        add(lamp.x + armDir, 4, lamp.z, BlockType.STONE_BRICKS);
        // Glowing Lantern
        add(lamp.x + armDir, 3, lamp.z, BlockType.LANTERN);
      }

      // 3. Skyscraper A: Corporate Glass Tower (x: 1..9, z: 1..11, height 22)
      const towerHeight = 22;
      for (let y = 1; y <= towerHeight; y++) {
        for (let x = 1; x <= 9; x++) {
          for (let z = 1; z <= 11; z++) {
            const isEdgeX = x === 1 || x === 9;
            const isEdgeZ = z === 1 || z === 11;
            const isCorner = isEdgeX && isEdgeZ;
            const isPerimeter = isEdgeX || isEdgeZ;
            const isFloorSlab = y % 4 === 0;

            if (isCorner) {
              // Solid Quartz Structural Columns
              add(x, y, z, BlockType.QUARTZ_BLOCK);
            } else if (isFloorSlab) {
              // Inter-floor concrete slabs
              add(x, y, z, BlockType.SMOOTH_STONE);
              // Ceiling light at center
              if (x === 5 && z === 6) {
                add(x, y, z, BlockType.SEA_LANTERN);
              }
            } else if (isPerimeter) {
              if (y === 1 && z === 11 && (x === 4 || x === 5 || x === 6)) {
                // Glass Entrance Doors
                add(x, y, z, BlockType.AIR);
              } else if (y === 1) {
                // Ground Floor Lobby Wall
                add(x, y, z, BlockType.QUARTZ_BLOCK);
              } else {
                // Floor-to-Ceiling Cyan Ribbon Glass Windows
                add(x, y, z, BlockType.STAINED_GLASS_CYAN);
              }
            } else {
              // Interior office floors
              add(x, y, z, BlockType.AIR);
            }
          }
        }
      }

      // Skyscraper A Rooftop: Helipad & Antenna
      const roofY = towerHeight + 1;
      for (let x = 1; x <= 9; x++) {
        for (let z = 1; z <= 11; z++) {
          const isParapet = x === 1 || x === 9 || z === 1 || z === 11;
          if (isParapet) {
            add(x, roofY, z, BlockType.QUARTZ_BLOCK);
          } else {
            // Helipad Surface (Black asphalt with yellow 'H')
            const isH =
              (x === 4 && z >= 4 && z <= 8) ||
              (x === 6 && z >= 4 && z <= 8) ||
              (z === 6 && x >= 4 && x <= 6);
            if (isH) {
              add(x, roofY, z, BlockType.YELLOW_CONCRETE);
            } else {
              add(x, roofY, z, BlockType.BLACK_CONCRETE);
            }
          }
        }
      }
      // Rooftop Communication Antenna
      for (let ay = 1; ay <= 4; ay++) {
        add(2, roofY + ay, 2, BlockType.IRON_BLOCK);
      }
      add(2, roofY + 5, 2, BlockType.TORCH);

      // 4. Skyscraper B: Luxury Residential High-Rise (x: 1..9, z: 19..30, height 16)
      const resHeight = 16;
      for (let y = 1; y <= resHeight; y++) {
        for (let x = 1; x <= 9; x++) {
          for (let z = 19; z <= 30; z++) {
            const isEdgeX = x === 1 || x === 9;
            const isEdgeZ = z === 19 || z === 30;
            const isCorner = isEdgeX && isEdgeZ;
            const isPerimeter = isEdgeX || isEdgeZ;
            const isFloorSlab = y % 3 === 0;

            if (isCorner) {
              add(x, y, z, BlockType.WHITE_CONCRETE);
            } else if (isFloorSlab) {
              add(x, y, z, BlockType.WHITE_CONCRETE);
            } else if (isPerimeter) {
              // Balcony glass cuts and brick architecture
              const isBalconyWindow = (z === 22 || z === 27) && !isEdgeX;
              if (isBalconyWindow) {
                add(x, y, z, BlockType.GLASS);
              } else {
                add(x, y, z, BlockType.BRICKS);
              }
            } else {
              add(x, y, z, BlockType.AIR);
            }
          }
        }
      }

      // Skyscraper B Rooftop: Penthouse Garden Terrace
      const resRoofY = resHeight + 1;
      for (let x = 1; x <= 9; x++) {
        for (let z = 19; z <= 30; z++) {
          const isParapet = x === 1 || x === 9 || z === 19 || z === 30;
          if (isParapet) {
            add(x, resRoofY, z, BlockType.GLASS);
          } else {
            add(x, resRoofY, z, BlockType.SMOOTH_STONE);
          }
        }
      }
      // Rooftop Garden patches & Candlelit Lounge
      add(3, resRoofY + 1, 22, BlockType.GRASS);
      add(3, resRoofY + 2, 22, BlockType.POPPY);
      add(7, resRoofY + 1, 22, BlockType.GRASS);
      add(7, resRoofY + 2, 22, BlockType.DANDELION);
      add(5, resRoofY + 1, 27, BlockType.OAK_PLANKS); // Terrace Table
      add(5, resRoofY + 2, 27, BlockType.CANDLE); // Lit Candle on Table
      add(4, resRoofY + 1, 27, BlockType.OAK_PLANKS); // Chair
      add(6, resRoofY + 1, 27, BlockType.OAK_PLANKS); // Chair

      // 5. Central Plaza with 5x5 Tiered Fountain (x: 22..30, z: 1..11)
      // Plaza pavement
      for (let x = 22; x <= 30; x++) {
        for (let z = 1; z <= 11; z++) {
          add(x, 1, z, BlockType.STONE_BRICKS);
        }
      }
      // Water Fountain at center (x: 24..28, z: 4..8)
      for (let fx = 24; fx <= 28; fx++) {
        for (let fz = 4; fz <= 8; fz++) {
          const isBorder = fx === 24 || fx === 28 || fz === 4 || fz === 8;
          if (isBorder) {
            add(fx, 2, fz, BlockType.STONE_BRICKS);
          } else {
            add(fx, 2, fz, BlockType.WATER);
          }
        }
      }
      // Center Fountain Spout & Glowstone core
      add(26, 2, 6, BlockType.GLOWSTONE);
      add(26, 3, 6, BlockType.STONE_BRICKS);
      add(26, 4, 6, BlockType.WATER);

      // Urban Plaza Trees
      const tree1 = { x: 23, z: 2 };
      const tree2 = { x: 29, z: 10 };
      for (const t of [tree1, tree2]) {
        for (let ty = 2; ty <= 4; ty++) {
          add(t.x, ty, t.z, BlockType.OAK_LOG);
        }
        for (let lx = -1; lx <= 1; lx++) {
          for (let lz = -1; lz <= 1; lz++) {
            add(t.x + lx, 4, t.z + lz, BlockType.OAK_LEAVES);
            add(t.x + lx, 5, t.z + lz, BlockType.OAK_LEAVES);
          }
        }
        add(t.x, 6, t.z, BlockType.OAK_LEAVES);
      }
      // Plaza flowerbeds & benches
      add(23, 2, 6, BlockType.OAK_PLANKS); // Bench
      add(29, 2, 6, BlockType.OAK_PLANKS); // Bench
      add(23, 2, 10, BlockType.GRASS);
      add(23, 3, 10, BlockType.BLUE_ORCHID);

      // 6. Commercial Mall & Parking Bay (x: 22..30, z: 19..30)
      // Building (x: 22..30, z: 24..30, height 6)
      for (let y = 1; y <= 6; y++) {
        for (let x = 22; x <= 30; x++) {
          for (let z = 24; z <= 30; z++) {
            const isEdgeX = x === 22 || x === 30;
            const isEdgeZ = z === 24 || z === 30;
            const isBorder = isEdgeX || isEdgeZ;
            if (y === 6) {
              add(x, y, z, BlockType.QUARTZ_BLOCK);
            } else if (isBorder) {
              if (z === 24 && (x === 25 || x === 26 || x === 27) && (y === 1 || y === 2)) {
                add(x, y, z, BlockType.GLASS); // Storefront glass
              } else {
                add(x, y, z, BlockType.WHITE_CONCRETE);
              }
            } else {
              add(x, y, z, BlockType.AIR);
            }
          }
        }
      }
      // Store lighting
      add(26, 5, 27, BlockType.SEA_LANTERN);

      // Parking Lot Surface (x: 22..30, z: 19..23)
      for (let x = 22; x <= 30; x++) {
        for (let z = 19; z <= 23; z++) {
          const isYellowStripe = x === 22 || x === 26 || x === 30;
          if (isYellowStripe && z >= 19 && z <= 22) {
            add(x, 1, z, BlockType.YELLOW_CONCRETE);
          } else {
            add(x, 1, z, BlockType.BLACK_CONCRETE);
          }
        }
      }

      // Parked Sleek Red Sports Car in parking bay (x: 23..25, z: 19..22)
      // Wheels
      add(23, 2, 19, BlockType.BLACK_CONCRETE);
      add(25, 2, 19, BlockType.BLACK_CONCRETE);
      add(23, 2, 22, BlockType.BLACK_CONCRETE);
      add(25, 2, 22, BlockType.BLACK_CONCRETE);
      // Car chassis & body
      add(24, 2, 19, BlockType.RED_CONCRETE);
      add(24, 2, 20, BlockType.RED_CONCRETE);
      add(24, 2, 21, BlockType.RED_CONCRETE);
      add(24, 2, 22, BlockType.RED_CONCRETE);
      // Car cabin & windshield
      add(24, 3, 20, BlockType.GLASS);
      add(24, 3, 21, BlockType.RED_CONCRETE);
      // Headlights & Taillights
      add(23, 2, 18, BlockType.GLOWSTONE);
      add(25, 2, 18, BlockType.GLOWSTONE);
      add(23, 2, 23, BlockType.REDSTONE_BLOCK);
      add(25, 2, 23, BlockType.REDSTONE_BLOCK);

      return blocks;
    },
  },
  {
    id: 'starter_cottage',
    name: 'Wooden Cottage',
    description: 'Cozy 7x5 wooden house with glass windows, plank roof, chest & crafting table.',
    icon: '🏡',
    width: 7,
    height: 5,
    depth: 6,
    generate: () => {
      const blocks: StructureBlock[] = [];
      const w = 7;
      const d = 6;
      const h = 4;

      // 1. Cobblestone Foundation floor
      for (let x = 0; x < w; x++) {
        for (let z = 0; z < d; z++) {
          blocks.push({ dx: x, dy: 0, dz: z, type: BlockType.COBBLESTONE });
        }
      }

      // 2. Wooden Plank Walls with corner logs
      for (let y = 1; y <= h; y++) {
        for (let x = 0; x < w; x++) {
          for (let z = 0; z < d; z++) {
            const isBorder = x === 0 || x === w - 1 || z === 0 || z === d - 1;
            const isCorner = (x === 0 || x === w - 1) && (z === 0 || z === d - 1);
            const isDoor = x === Math.floor(w / 2) && z === 0 && (y === 1 || y === 2);
            const isWindow =
              (y === 2 || y === 3) &&
              ((z === 0 && (x === 2 || x === 4)) ||
                (z === d - 1 && (x === 2 || x === 4)) ||
                (x === 0 && z === 3) ||
                (x === w - 1 && z === 3));

            if (isDoor) {
              blocks.push({ dx: x, dy: y, dz: z, type: BlockType.AIR });
            } else if (isCorner) {
              blocks.push({ dx: x, dy: y, dz: z, type: BlockType.OAK_LOG });
            } else if (isWindow) {
              blocks.push({ dx: x, dy: y, dz: z, type: BlockType.GLASS });
            } else if (isBorder) {
              blocks.push({ dx: x, dy: y, dz: z, type: BlockType.OAK_PLANKS });
            } else {
              // Air interior
              blocks.push({ dx: x, dy: y, dz: z, type: BlockType.AIR });
            }
          }
        }
      }

      // 3. Furniture inside
      blocks.push({ dx: 1, dy: 1, dz: d - 2, type: BlockType.CRAFTING_TABLE });
      blocks.push({ dx: 2, dy: 1, dz: d - 2, type: BlockType.FURNACE });
      blocks.push({ dx: w - 2, dy: 1, dz: d - 2, type: BlockType.CHEST });
      blocks.push({ dx: 1, dy: 3, dz: 1, type: BlockType.TORCH });
      blocks.push({ dx: w - 2, dy: 3, dz: 1, type: BlockType.TORCH });

      // 4. Peaked Roof
      for (let x = -1; x <= w; x++) {
        for (let z = -1; z <= d; z++) {
          blocks.push({ dx: x, dy: h + 1, dz: z, type: BlockType.OAK_PLANKS });
        }
      }
      for (let x = 1; x <= w - 2; x++) {
        for (let z = 1; z <= d - 2; z++) {
          blocks.push({ dx: x, dy: h + 2, dz: z, type: BlockType.OAK_PLANKS });
        }
      }

      return blocks;
    },
  },
  {
    id: 'watchtower',
    name: 'Castle Watchtower',
    description: 'Tall 5x5 stone brick defense tower with battlements and lookout platform.',
    icon: '🏰',
    width: 5,
    height: 10,
    depth: 5,
    generate: () => {
      const blocks: StructureBlock[] = [];
      const size = 5;
      const height = 9;

      // Base to tower platform
      for (let y = 0; y <= height; y++) {
        for (let x = 0; x < size; x++) {
          for (let z = 0; z < size; z++) {
            const isBorder = x === 0 || x === size - 1 || z === 0 || z === size - 1;
            const isDoor = x === 2 && z === 0 && (y === 1 || y === 2);

            if (y === 0 || y === height) {
              blocks.push({ dx: x, dy: y, dz: z, type: BlockType.BRICKS });
            } else if (isDoor) {
              blocks.push({ dx: x, dy: y, dz: z, type: BlockType.AIR });
            } else if (isBorder) {
              // Arrow slit windows
              const isSlit = y % 3 === 0 && (x === 2 || z === 2);
              blocks.push({
                dx: x,
                dy: y,
                dz: z,
                type: isSlit ? BlockType.GLASS : BlockType.BRICKS,
              });
            } else {
              blocks.push({ dx: x, dy: y, dz: z, type: BlockType.AIR });
            }
          }
        }
      }

      // Parapet / Battlements at top
      const topY = height + 1;
      for (let x = -1; x <= size; x++) {
        for (let z = -1; z <= size; z++) {
          const isOuterBorder = x === -1 || x === size || z === -1 || z === size;
          if (isOuterBorder) {
            // Crenels / alternating battlements
            if ((x + z) % 2 === 0) {
              blocks.push({ dx: x, dy: topY, dz: z, type: BlockType.COBBLESTONE });
            }
          }
        }
      }

      // Torches at 4 corners
      blocks.push({ dx: 0, dy: topY, dz: 0, type: BlockType.TORCH });
      blocks.push({ dx: size - 1, dy: topY, dz: 0, type: BlockType.TORCH });
      blocks.push({ dx: 0, dy: topY, dz: size - 1, type: BlockType.TORCH });
      blocks.push({ dx: size - 1, dy: topY, dz: size - 1, type: BlockType.TORCH });

      return blocks;
    },
  },
  {
    id: 'desert_pyramid',
    name: 'Desert Pyramid',
    description: 'Mystical tiered sandstone pyramid with hidden treasure chamber inside.',
    icon: '🔺',
    width: 9,
    height: 5,
    depth: 9,
    generate: () => {
      const blocks: StructureBlock[] = [];
      const baseSize = 9;

      for (let tier = 0; tier < 5; tier++) {
        const min = tier;
        const max = baseSize - 1 - tier;
        for (let x = min; x <= max; x++) {
          for (let z = min; z <= max; z++) {
            // Hollow inner center for treasure
            if (tier === 1 && x >= 3 && x <= 5 && z >= 3 && z <= 5) {
              blocks.push({ dx: x, dy: tier, dz: z, type: BlockType.AIR });
            } else {
              blocks.push({ dx: x, dy: tier, dz: z, type: BlockType.SAND });
            }
          }
        }
      }

      // Secret treasure chest inside
      blocks.push({ dx: 4, dy: 1, dz: 4, type: BlockType.CHEST });
      blocks.push({ dx: 4, dy: 0, dz: 4, type: BlockType.TNT }); // classic trap!
      blocks.push({ dx: 4, dy: 2, dz: 4, type: BlockType.TORCH });

      return blocks;
    },
  },
  {
    id: 'wheat_farm',
    name: 'Irrigated Farm Plot',
    description: '7x7 farming field with central water irrigation, dirt beds and surrounding torches.',
    icon: '🌾',
    width: 7,
    height: 2,
    depth: 7,
    generate: () => {
      const blocks: StructureBlock[] = [];
      for (let x = 0; x < 7; x++) {
        for (let z = 0; z < 7; z++) {
          const isCenter = x === 3 && z === 3;
          if (isCenter) {
            blocks.push({ dx: x, dy: 0, dz: z, type: BlockType.WATER });
          } else {
            blocks.push({ dx: x, dy: 0, dz: z, type: BlockType.DIRT });
            // Crop / flower on top
            if (Math.random() > 0.4) {
              blocks.push({ dx: x, dy: 1, dz: z, type: BlockType.DANDELION });
            }
          }
        }
      }
      // Corner torches
      blocks.push({ dx: 0, dy: 1, dz: 0, type: BlockType.TORCH });
      blocks.push({ dx: 6, dy: 1, dz: 0, type: BlockType.TORCH });
      blocks.push({ dx: 0, dy: 1, dz: 6, type: BlockType.TORCH });
      blocks.push({ dx: 6, dy: 1, dz: 6, type: BlockType.TORCH });

      return blocks;
    },
  },
  {
    id: 'bridge_walkway',
    name: 'Elevated Bridge',
    description: 'Long sturdy wooden walkway with supporting stone pillars and safety railings.',
    icon: '🌉',
    width: 3,
    height: 4,
    depth: 12,
    generate: () => {
      const blocks: StructureBlock[] = [];
      // Deck at y=3
      for (let z = 0; z < 12; z++) {
        // Floor
        blocks.push({ dx: 0, dy: 3, dz: z, type: BlockType.OAK_PLANKS });
        blocks.push({ dx: 1, dy: 3, dz: z, type: BlockType.OAK_PLANKS });
        blocks.push({ dx: 2, dy: 3, dz: z, type: BlockType.OAK_PLANKS });

        // Railings
        blocks.push({ dx: 0, dy: 4, dz: z, type: BlockType.OAK_LOG });
        blocks.push({ dx: 2, dy: 4, dz: z, type: BlockType.OAK_LOG });

        // Pillars at z=0, z=6, z=11
        if (z === 0 || z === 6 || z === 11) {
          for (let y = 0; y < 3; y++) {
            blocks.push({ dx: 0, dy: y, dz: z, type: BlockType.COBBLESTONE });
            blocks.push({ dx: 2, dy: y, dz: z, type: BlockType.COBBLESTONE });
          }
        }
      }
      // Torches along walkway
      blocks.push({ dx: 0, dy: 5, dz: 2, type: BlockType.TORCH });
      blocks.push({ dx: 2, dy: 5, dz: 6, type: BlockType.TORCH });
      blocks.push({ dx: 0, dy: 5, dz: 10, type: BlockType.TORCH });

      return blocks;
    },
  },
  {
    id: 'voxel_car_build',
    name: 'Voxel Offroader Car',
    description: '3D full-scale offroad car build with obsidian tires, red brick body, glass cockpit & torch lights.',
    icon: '🚗',
    width: 5,
    height: 4,
    depth: 6,
    generate: () => {
      const blocks: StructureBlock[] = [];
      // 4 Obsidian Tires at corners
      const tires = [
        [0, 0, 0], [4, 0, 0],
        [0, 0, 4], [4, 0, 4]
      ];
      for (const [tx, ty, tz] of tires) {
        blocks.push({ dx: tx, dy: ty, dz: tz, type: BlockType.OBSIDIAN });
        blocks.push({ dx: tx, dy: ty + 1, dz: tz, type: BlockType.OBSIDIAN });
      }

      // Chassis frame
      for (let x = 1; x <= 3; x++) {
        for (let z = 0; z <= 5; z++) {
          blocks.push({ dx: x, dy: 1, dz: z, type: BlockType.COBBLESTONE });
        }
      }

      // Red Brick Body & hood
      for (let x = 0; x <= 4; x++) {
        for (let z = 0; z <= 5; z++) {
          if ((x === 0 || x === 4) && (z === 0 || z === 4)) continue; // tire cutouts
          blocks.push({ dx: x, dy: 2, dz: z, type: BlockType.BRICKS });
        }
      }

      // Cabin with Glass Windshield & Windows
      for (let x = 1; x <= 3; x++) {
        for (let z = 1; z <= 3; z++) {
          const isWindshield = z === 3;
          blocks.push({ dx: x, dy: 3, dz: z, type: isWindshield ? BlockType.GLASS : BlockType.BRICKS });
        }
      }

      // Roof
      for (let x = 1; x <= 3; x++) {
        for (let z = 1; z <= 3; z++) {
          blocks.push({ dx: x, dy: 4, dz: z, type: BlockType.BRICKS });
        }
      }

      // Headlight Torches
      blocks.push({ dx: 1, dy: 2, dz: 6, type: BlockType.TORCH });
      blocks.push({ dx: 3, dy: 2, dz: 6, type: BlockType.TORCH });
      // Interior seat & chest in trunk
      blocks.push({ dx: 2, dy: 2, dz: 2, type: BlockType.OAK_PLANKS });
      blocks.push({ dx: 2, dy: 2, dz: 0, type: BlockType.CHEST });

      return blocks;
    },
  },
  {
    id: 'voxel_bike_build',
    name: 'Voxel Motorcycle / Bike',
    description: 'Sleek custom motorcycle build with dual obsidian wheels, engine block & torch beam.',
    icon: '🏍️',
    width: 3,
    height: 3,
    depth: 5,
    generate: () => {
      const blocks: StructureBlock[] = [];
      // Front and Rear 2-block high wheels
      blocks.push({ dx: 1, dy: 0, dz: 0, type: BlockType.OBSIDIAN });
      blocks.push({ dx: 1, dy: 1, dz: 0, type: BlockType.OBSIDIAN });
      blocks.push({ dx: 1, dy: 0, dz: 4, type: BlockType.OBSIDIAN });
      blocks.push({ dx: 1, dy: 1, dz: 4, type: BlockType.OBSIDIAN });

      // Frame & Engine
      blocks.push({ dx: 1, dy: 1, dz: 1, type: BlockType.IRON_ORE });
      blocks.push({ dx: 1, dy: 1, dz: 2, type: BlockType.STONE });
      blocks.push({ dx: 1, dy: 1, dz: 3, type: BlockType.IRON_ORE });

      // Seat & Gas tank
      blocks.push({ dx: 1, dy: 2, dz: 1, type: BlockType.OAK_PLANKS });
      blocks.push({ dx: 1, dy: 2, dz: 2, type: BlockType.BRICKS });
      blocks.push({ dx: 1, dy: 2, dz: 3, type: BlockType.BRICKS });

      // Handlebars
      blocks.push({ dx: 0, dy: 2, dz: 4, type: BlockType.TORCH });
      blocks.push({ dx: 2, dy: 2, dz: 4, type: BlockType.TORCH });
      blocks.push({ dx: 1, dy: 3, dz: 4, type: BlockType.TORCH });

      return blocks;
    },
  },
  {
    id: 'voxel_boat_build',
    name: 'Large Ocean Clipper Boat',
    description: 'Full-scale water ship with oak hull, tall mast with snow sail, deck & lanterns.',
    icon: '⛵',
    width: 5,
    height: 8,
    depth: 10,
    generate: () => {
      const blocks: StructureBlock[] = [];
      const w = 5;
      const d = 10;

      // Curved Hull in water (y=0 to y=2)
      for (let z = 0; z < d; z++) {
        for (let x = 0; x < w; x++) {
          const isEdge = x === 0 || x === w - 1 || z === 0 || z === d - 1;
          blocks.push({ dx: x, dy: 0, dz: z, type: BlockType.OAK_PLANKS });
          if (isEdge) {
            blocks.push({ dx: x, dy: 1, dz: z, type: BlockType.OAK_LOG });
            blocks.push({ dx: x, dy: 2, dz: z, type: BlockType.OAK_PLANKS });
          } else {
            blocks.push({ dx: x, dy: 1, dz: z, type: BlockType.OAK_PLANKS });
          }
        }
      }

      // Mast at z=5
      for (let y = 2; y <= 7; y++) {
        blocks.push({ dx: 2, dy: y, dz: 5, type: BlockType.OAK_LOG });
      }

      // Big White Snow Sail
      for (let y = 4; y <= 6; y++) {
        for (let x = 0; x <= 4; x++) {
          blocks.push({ dx: x, dy: y, dz: 5, type: BlockType.SNOW });
        }
      }

      // Torches on bow and stern
      blocks.push({ dx: 2, dy: 3, dz: 0, type: BlockType.TORCH });
      blocks.push({ dx: 2, dy: 3, dz: d - 1, type: BlockType.TORCH });
      blocks.push({ dx: 2, dy: 2, dz: 2, type: BlockType.CHEST });

      return blocks;
    },
  },
  {
    id: 'ocean_lighthouse',
    name: 'Ocean Lighthouse',
    description: 'Towering red & white striped seaside beacon with panoramic observation dome.',
    icon: '🗼',
    width: 5,
    height: 14,
    depth: 5,
    generate: () => {
      const blocks: StructureBlock[] = [];
      const h = 13;
      for (let y = 0; y <= h; y++) {
        // Alternating red bricks and white snow bands
        const blockType = Math.floor(y / 2) % 2 === 0 ? BlockType.BRICKS : BlockType.SNOW;
        for (let x = 0; x < 5; x++) {
          for (let z = 0; z < 5; z++) {
            const isBorder = x === 0 || x === 4 || z === 0 || z === 4;
            const isDoor = x === 2 && z === 0 && (y === 1 || y === 2);
            if (isDoor) continue;
            if (isBorder || y === 0 || y === h) {
              blocks.push({ dx: x, dy: y, dz: z, type: blockType });
            }
          }
        }
      }
      // Glass Lamp Room at top
      for (let x = 1; x <= 3; x++) {
        for (let z = 1; z <= 3; z++) {
          blocks.push({ dx: x, dy: h + 1, dz: z, type: BlockType.GLASS });
        }
      }
      // Bright central beacon fire
      blocks.push({ dx: 2, dy: h + 1, dz: 2, type: BlockType.TORCH });
      blocks.push({ dx: 2, dy: h + 2, dz: 2, type: BlockType.BRICKS });
      return blocks;
    },
  },
  {
    id: 'royal_castle',
    name: 'Royal Medieval Fortress',
    description: 'Grand 11x11 stone fortress with 4 defensive corner towers, gatehouse, battlements & inner courtyard.',
    icon: '🏰',
    width: 11,
    height: 9,
    depth: 11,
    generate: () => {
      const blocks: StructureBlock[] = [];
      const size = 11;
      const wallH = 5;
      const towerH = 8;

      // 1. Cobblestone Courtyard Floor
      for (let x = 0; x < size; x++) {
        for (let z = 0; z < size; z++) {
          blocks.push({ dx: x, dy: 0, dz: z, type: BlockType.COBBLESTONE });
        }
      }

      // 2. Outer Curtain Walls
      for (let y = 1; y <= wallH; y++) {
        for (let x = 0; x < size; x++) {
          for (let z = 0; z < size; z++) {
            const isOuter = x === 0 || x === size - 1 || z === 0 || z === size - 1;
            const isGate = (x === 4 || x === 5 || x === 6) && z === 0 && (y === 1 || y === 2 || y === 3);
            if (isGate) continue;
            if (isOuter) {
              blocks.push({ dx: x, dy: y, dz: z, type: BlockType.BRICKS });
            }
          }
        }
      }

      // 3. Four Corner Defensive Towers (3x3 at each corner)
      const corners = [
        { cx: 0, cz: 0 },
        { cx: size - 3, cz: 0 },
        { cx: 0, cz: size - 3 },
        { cx: size - 3, cz: size - 3 },
      ];

      for (const { cx, cz } of corners) {
        for (let y = 1; y <= towerH; y++) {
          for (let dx = 0; dx < 3; dx++) {
            for (let dz = 0; dz < 3; dz++) {
              const isTowerWall = dx === 0 || dx === 2 || dz === 0 || dz === 2;
              if (isTowerWall || y === towerH) {
                blocks.push({ dx: cx + dx, dy: y, dz: cz + dz, type: BlockType.COBBLESTONE });
              }
            }
          }
        }
        // Tower parapets and torch
        for (let dx = 0; dx < 3; dx++) {
          for (let dz = 0; dz < 3; dz++) {
            if ((dx + dz) % 2 === 0) {
              blocks.push({ dx: cx + dx, dy: towerH + 1, dz: cz + dz, type: BlockType.BRICKS });
            }
          }
        }
        blocks.push({ dx: cx + 1, dy: towerH + 1, dz: cz + 1, type: BlockType.TORCH });
      }

      // 4. Center Royal Throne / Monument in Courtyard
      blocks.push({ dx: 5, dy: 1, dz: 5, type: BlockType.GOLD_ORE });
      blocks.push({ dx: 5, dy: 2, dz: 5, type: BlockType.TORCH });
      blocks.push({ dx: 4, dy: 1, dz: 5, type: BlockType.OAK_PLANKS });
      blocks.push({ dx: 6, dy: 1, dz: 5, type: BlockType.OAK_PLANKS });
      blocks.push({ dx: 5, dy: 1, dz: 7, type: BlockType.CHEST });

      return blocks;
    },
  },
  {
    id: 'modern_villa',
    name: 'Modern Glass Villa & Pool',
    description: 'Sleek 9x9 contemporary mansion with floor-to-ceiling glass panoramic walls, wood decking & pool.',
    icon: '🏡',
    width: 9,
    height: 6,
    depth: 9,
    generate: () => {
      const blocks: StructureBlock[] = [];
      const size = 9;

      // 1. Foundation: Smooth stone with oak wood patio
      for (let x = 0; x < size; x++) {
        for (let z = 0; z < size; z++) {
          if (x >= 6 && z >= 2 && z <= 6) {
            // Outdoor pool
            blocks.push({ dx: x, dy: 0, dz: z, type: BlockType.WATER });
          } else {
            blocks.push({ dx: x, dy: 0, dz: z, type: BlockType.OAK_PLANKS });
          }
        }
      }

      // 2. Villa Structure (x: 0..5, z: 0..8)
      for (let y = 1; y <= 4; y++) {
        for (let x = 0; x <= 5; x++) {
          for (let z = 0; z <= 8; z++) {
            const isExterior = x === 0 || x === 5 || z === 0 || z === 8;
            const isEntrance = x === 2 && z === 0 && (y === 1 || y === 2);
            if (isEntrance) continue;

            if (isExterior) {
              const isGlassWall = (y === 2 || y === 3) && (z === 4 || z === 5 || x === 5 || x === 0);
              blocks.push({
                dx: x,
                dy: y,
                dz: z,
                type: isGlassWall ? BlockType.GLASS : BlockType.SNOW,
              });
            } else {
              blocks.push({ dx: x, dy: y, dz: z, type: BlockType.AIR });
            }
          }
        }
      }

      // 3. Flat Modern Roof with Overhang
      for (let x = -1; x <= 6; x++) {
        for (let z = -1; z <= 9; z++) {
          blocks.push({ dx: x, dy: 5, dz: z, type: BlockType.SNOW });
        }
      }

      // 4. Interior Luxury Furnishings
      blocks.push({ dx: 1, dy: 1, dz: 7, type: BlockType.BOOKSHELF });
      blocks.push({ dx: 1, dy: 2, dz: 7, type: BlockType.BOOKSHELF });
      blocks.push({ dx: 2, dy: 1, dz: 7, type: BlockType.CHEST });
      blocks.push({ dx: 4, dy: 1, dz: 1, type: BlockType.CRAFTING_TABLE });
      blocks.push({ dx: 4, dy: 1, dz: 2, type: BlockType.FURNACE });
      blocks.push({ dx: 2, dy: 3, dz: 4, type: BlockType.TORCH });

      return blocks;
    },
  },
  {
    id: 'pagoda_temple',
    name: 'Japanese Pagoda Shrine',
    description: 'Traditional 7x7 multi-tiered Asian pagoda with flared roofs, wooden pillars & meditation sanctuary.',
    icon: '⛩️',
    width: 7,
    height: 11,
    depth: 7,
    generate: () => {
      const blocks: StructureBlock[] = [];
      const size = 7;

      // Base stone platform
      for (let x = 0; x < size; x++) {
        for (let z = 0; z < size; z++) {
          blocks.push({ dx: x, dy: 0, dz: z, type: BlockType.COBBLESTONE });
        }
      }

      // Tier 1: Oak logs and red brick walls
      for (let y = 1; y <= 4; y++) {
        for (let x = 1; x <= 5; x++) {
          for (let z = 1; z <= 5; z++) {
            const isCorner = (x === 1 || x === 5) && (z === 1 || z === 5);
            const isBorder = x === 1 || x === 5 || z === 1 || z === 5;
            const isDoor = x === 3 && z === 1 && (y === 1 || y === 2);
            if (isDoor) continue;
            if (isCorner) {
              blocks.push({ dx: x, dy: y, dz: z, type: BlockType.OAK_LOG });
            } else if (isBorder) {
              blocks.push({ dx: x, dy: y, dz: z, type: BlockType.BRICKS });
            }
          }
        }
      }

      // Tier 1 Flared Eaves Roof
      for (let x = 0; x < size; x++) {
        for (let z = 0; z < size; z++) {
          blocks.push({ dx: x, dy: 5, dz: z, type: BlockType.NETHERRACK });
        }
      }

      // Tier 2: Smaller upper sanctum
      for (let y = 6; y <= 8; y++) {
        for (let x = 2; x <= 4; x++) {
          for (let z = 2; z <= 4; z++) {
            const isBorder = x === 2 || x === 4 || z === 2 || z === 4;
            if (isBorder) {
              blocks.push({ dx: x, dy: y, dz: z, type: BlockType.OAK_PLANKS });
            }
          }
        }
      }

      // Top Peak Roof & Spire
      for (let x = 1; x <= 5; x++) {
        for (let z = 1; z <= 5; z++) {
          blocks.push({ dx: x, dy: 9, dz: z, type: BlockType.NETHERRACK });
        }
      }
      blocks.push({ dx: 3, dy: 10, dz: 3, type: BlockType.GOLD_ORE });
      blocks.push({ dx: 3, dy: 11, dz: 3, type: BlockType.TORCH });

      return blocks;
    },
  },
  {
    id: 'sky_island',
    name: 'Floating Sky Island',
    description: 'Floating celestial biome with ancient stone base, lush grass plateau, oak tree & gold ore.',
    icon: '🛸',
    width: 9,
    height: 9,
    depth: 9,
    generate: () => {
      const blocks: StructureBlock[] = [];
      const radius = 4;
      const centerY = 3;

      // Inverted cone / organic floating island base
      for (let dy = -3; dy <= 0; dy++) {
        const curR = radius + dy * 0.8;
        for (let dx = -radius; dx <= radius; dx++) {
          for (let dz = -radius; dz <= radius; dz++) {
            if (dx * dx + dz * dz <= curR * curR) {
              const block = dy === 0 ? BlockType.GRASS : dy === -1 ? BlockType.DIRT : BlockType.STONE;
              blocks.push({ dx: 4 + dx, dy: centerY + dy, dz: 4 + dz, type: block });
            }
          }
        }
      }

      // Center Oak Tree on top of island
      for (let ty = 1; ty <= 4; ty++) {
        blocks.push({ dx: 4, dy: centerY + ty, dz: 4, type: BlockType.OAK_LOG });
      }
      // Tree Leaves
      for (let lx = -2; lx <= 2; lx++) {
        for (let lz = -2; lz <= 2; lz++) {
          for (let ly = 3; ly <= 5; ly++) {
            if (Math.abs(lx) + Math.abs(lz) <= 3) {
              blocks.push({ dx: 4 + lx, dy: centerY + ly, dz: 4 + lz, type: BlockType.OAK_LEAVES });
            }
          }
        }
      }

      // Treasure on island
      blocks.push({ dx: 3, dy: centerY + 1, dz: 3, type: BlockType.CHEST });
      blocks.push({ dx: 5, dy: centerY + 1, dz: 5, type: BlockType.TORCH });
      blocks.push({ dx: 2, dy: centerY + 1, dz: 4, type: BlockType.POPPY });
      blocks.push({ dx: 6, dy: centerY + 1, dz: 3, type: BlockType.DANDELION });

      return blocks;
    },
  },
  {
    id: 'boss_arena',
    name: 'Obsidian Boss Colosseum',
    description: '17x17 dark obsidian combat arena with 4 glowing crystal pillars, soul lanterns & central dais.',
    icon: '🏟️',
    width: 17,
    height: 11,
    depth: 17,
    generate: () => {
      const blocks: StructureBlock[] = [];
      const r = 8;
      const cx = 8;
      const cz = 8;

      for (let x = 0; x < 17; x++) {
        for (let z = 0; z < 17; z++) {
          const dist = Math.hypot(x - cx, z - cz);
          if (dist <= r + 0.4) {
            const isRim = dist >= r - 0.9;
            const isCenter = dist <= 2.4;
            blocks.push({
              dx: x,
              dy: 0,
              dz: z,
              type: isCenter ? BlockType.GOLD_BLOCK : isRim ? BlockType.OBSIDIAN : BlockType.STONE_BRICKS,
            });
            for (let clearY = 1; clearY <= 7; clearY++) {
              blocks.push({ dx: x, dy: clearY, dz: z, type: BlockType.AIR });
            }
            if (isRim) {
              blocks.push({ dx: x, dy: 1, dz: z, type: BlockType.OBSIDIAN });
              if ((x + z) % 2 === 0) {
                blocks.push({ dx: x, dy: 2, dz: z, type: BlockType.SOUL_LANTERN });
              }
            }
          }
        }
      }

      // 4 Obsidian & Sea Lantern Dragon Crystal Towers
      const towers = [
        [3, 3],
        [13, 3],
        [3, 13],
        [13, 13],
      ];
      for (const [tx, tz] of towers) {
        for (let y = 1; y <= 8; y++) {
          blocks.push({ dx: tx, dy: y, dz: tz, type: BlockType.OBSIDIAN });
        }
        blocks.push({ dx: tx, dy: 9, dz: tz, type: BlockType.SEA_LANTERN });
        blocks.push({ dx: tx, dy: 10, dz: tz, type: BlockType.GLOWSTONE });
      }

      return blocks;
    },
  },
];

// Spawns a structure into the world with history recorded for undo
export function placeStructure(
  world: VoxelWorld,
  originX: number,
  originY: number,
  originZ: number,
  template: StructureTemplate,
  onHistoryRecord?: (historyEntry: { x: number; y: number; z: number; oldType: BlockType; newType: BlockType }[]) => void
) {
  const blocks = template.generate();
  const history: { x: number; y: number; z: number; oldType: BlockType; newType: BlockType }[] = [];

  for (const b of blocks) {
    const wx = originX + b.dx;
    const wy = originY + b.dy;
    const wz = originZ + b.dz;

    if (wy > 0 && wy < 96) {
      const oldType = world.getBlock(wx, wy, wz);
      if (oldType === BlockType.BEDROCK && wy <= 4) continue;
      if (oldType !== b.type) {
        history.push({ x: wx, y: wy, z: wz, oldType, newType: b.type });
        world.setBlock(wx, wy, wz, b.type);
      }
    }
  }

  if (history.length > 0) {
    world.rebuildDirtyChunks();
  }
  sounds.playBlockPlace();

  if (onHistoryRecord && history.length > 0) {
    onHistoryRecord(history);
  }
}
