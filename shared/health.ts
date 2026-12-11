export type Nutrients = { calories: number; protein: number; fat: number; carbs: number }
export type Exercise = { id: string; name: string; kind: 'strength' | 'cardio'; bodyweight: boolean }
export type Product = { id: string; name: string; brand: string; per100: Nutrients }
export type StrengthSet = { reps: number; weight: number }
export type WorkoutEntryInput = { id: string; exerciseId: string; sets: StrengthSet[]; minutes: number | null; distanceKm: number | null }
export type WorkoutEntry = WorkoutEntryInput & { exercise: Exercise }
export type WorkoutInput = { name: string; date: string; location: 'home' | 'gym' | 'outdoors' | 'other'; note: string; entries: WorkoutEntryInput[]; source?: { kind: 'workouts' | 'templates'; id: string } }
export type Workout = Omit<WorkoutInput, 'entries' | 'source'> & { id: string; entries: WorkoutEntry[] }
export type WorkoutTemplate = Omit<Workout, 'date'>
export type MealKind = 'breakfast' | 'lunch' | 'dinner' | 'snack'
export type MealItemInput = { id: string; productId: string; grams: number }
export type MealItem = MealItemInput & { product: Product }
export type MealInput = { date: string; kind: MealKind; name: string; note: string; items: MealItemInput[]; photo?: string | null }
export type Meal = Omit<MealInput, 'items' | 'photo'> & { id: string; items: MealItem[]; hasPhoto: boolean; photoVersion: string | null }
export type Wellbeing = { id: string; date: string; score: number; note: string }
export type HealthSettings = { timeZone: string; goals: { [K in keyof Nutrients]: number | null } }
export type HealthState = { exercises: Exercise[]; products: Product[]; workouts: Workout[]; templates: WorkoutTemplate[]; meals: Meal[]; wellbeing: Wellbeing[]; settings: HealthSettings | null }
export type HealthEntityMap = Pick<HealthState, 'exercises' | 'products' | 'workouts' | 'templates' | 'meals' | 'wellbeing'>
export type HealthCollection = keyof HealthEntityMap
export type HealthSummary = { date: string; nutrition: Nutrients; meals: Meal[]; workouts: Workout[]; wellbeing: Wellbeing | null }
export type HealthDay = { date: string; nutrition: Nutrients | null; workouts: number; cardioMinutes: number; distanceKm: number; wellbeing: number | null }
export type ExercisePoint = { date: string; mode: 'weighted' | 'bodyweight' | 'cardio'; sets: number; reps: number; maxWeight: number | null; volume: number | null; minutes: number; distanceKm: number | null; pace: number | null }
export type HealthStats = { days: HealthDay[]; workoutCount: number; cardioMinutes: number; distanceKm: number; exercisePoints: ExercisePoint[] }
export type HealthAiOperation = 'parse-workout' | 'recognize-food' | 'explain-progress' | 'suggest-workout'
export type HealthAiInput =
  | { operation: 'parse-workout'; text: string; date: string }
  | { operation: 'recognize-food'; text: string; photo: string; mode: 'dish' | 'label'; date: string }
  | { operation: 'explain-progress'; text?: string; to: string; days: 1 | 7 | 30 | 90; exerciseId?: string }
  | { operation: 'suggest-workout'; text: string; date: string; location: Workout['location']; minutes: number; equipment: string; experience: 'beginner' | 'regular' }
export type HealthAiWorkout = { name: string; location: Workout['location']; entries: {
  exerciseId: string | null; name: string; kind: Exercise['kind']; bodyweight: boolean;
  sets: { reps: number | null; weight: number | null }[]; minutes: number | null; distanceKm: number | null
}[] }
export type HealthAiFood = { name: string; components: { name: string; productId: string | null; estimatedGrams: number | null }[]; label: { name: string; brand: string; per100: Nutrients } | null }
export type HealthAiFact = { id: string; label: string; value: number | null; unit: string }
export type HealthAiResult = { message: string; questions: string[]; warnings: string[] } & (
  | { operation: 'parse-workout' | 'suggest-workout'; workout: HealthAiWorkout }
  | { operation: 'recognize-food'; food: HealthAiFood }
  | { operation: 'explain-progress'; observations: { factId: string; text: string }[]; facts: HealthAiFact[] }
)
export type HealthAiReply = { status: 'unavailable'; message: string; operation: HealthAiOperation } | (HealthAiResult & {
  status: 'completed'; model: string; promptTokens: number | null; completionTokens: number | null; executionMs: number | null; delayMs: number | null
})
export type HealthAiUnavailable = { code: 'not-configured' | 'invalid-configuration'; message: string }
export type HealthAiProvider = 'runpod' | 'openrouter' | 'polza'
export type HealthCapabilities = { ai: boolean; photoAttachments: true; provider: HealthAiProvider | null; model: string | null; monthlyRequests: { used: number; limit: number }; aiUnavailable: HealthAiUnavailable | null }
