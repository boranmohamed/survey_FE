import { useState } from "react";
import { Trash2 } from "lucide-react";
import { StarRating } from "./StarRating";
import { getBothLanguages } from "@/lib/bilingual";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { RadioGroup, RadioGroupItem } from "./ui/radio-group";
import { Label } from "./ui/label";
import { Checkbox } from "./ui/checkbox";
import { Badge } from "./ui/badge";
import { Slider } from "./ui/slider";
import { Button } from "./ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "./ui/accordion";

// All supported question types from the API
type QuestionType =
  | "scale"
  | "radio"
  | "text_field"
  | "text_area"
  | "checkbox"
  | "checkbox_list"
  | "dropdown_list"
  | "select" // API uses "select"; we normalize to dropdown_list for display
  | "star_rating"
  | "emoji_question"
  | "rank"
  | "number"
  | "email"
  // Legacy types for backward compatibility
  | "rating"
  | "text"
  | "choice";

interface QuestionCardProps {
  /**
   * Question text to display (for non-bilingual surveys)
   */
  question?: string | null;
  /**
   * Bilingual question text (for bilingual surveys) - English and Arabic separately
   */
  questionBilingual?: { en: string; ar: string } | null;
  /**
   * Whether this is a bilingual survey
   */
  isBilingual?: boolean;
  /**
   * Question type: supports all API question types
   */
  type: QuestionType;
  /**
   * Options for choice type questions (radio, checkbox_list, dropdown_list, rank) - for non-bilingual
   */
  options?: string[];
  /**
   * Bilingual options (for bilingual surveys) - English and Arabic separately
   */
  optionsBilingual?: Array<{ en: string; ar: string }>;
  /**
   * Question number/index
   */
  questionNumber?: number;
  /**
   * Question specification ID from the planner API
   */
  spec_id?: string;
  /**
   * Whether the question is required
   */
  required?: boolean;
  /**
   * Validation rules for the question
   */
  validation?: any;
  constraints?: Record<string, unknown>;
  optionIds?: string[];
  /**
   * Skip logic conditions for the question
   */
  skip_logic?: any;
  /**
   * Scale information for scale and emoji_question types
   */
  scale?: {
    min: number;
    max: number;
    labels?: {
      min?: string;
      max?: string;
    };
  };
  /**
   * Whether to show the metadata accordion section (default: false)
   */
  showMetadata?: boolean;
  /**
   * Callback function called when delete button is clicked
   * Only shown if this prop is provided
   */
  onDelete?: () => void;
  /**
   * Whether the delete action is in progress
   */
  isDeleting?: boolean;
}

/**
 * QuestionCard - Displays a survey question with appropriate input component
 * 
 * Handles all question types from the API:
 * - scale: Slider with min/max labels
 * - radio: Radio button group
 * - text_field: Single-line text input
 * - text_area: Multi-line textarea
 * - checkbox: Single checkbox (for agreement/consent)
 * - checkbox_list: Multiple checkboxes (multi-select)
 * - dropdown_list: Select dropdown
 * - star_rating: Interactive star rating component
 * - emoji_question: Emoji buttons with scale
 * - rank: Ranking interface for ordering items
 * - number: Number input
 * - email: Email input
 * 
 * Also supports legacy types for backward compatibility:
 * - rating → star_rating
 * - text → text_area
 * - choice → radio
 * 
 * Optionally displays metadata fields (spec_id, required, validation, skip_logic, scale)
 * in an expandable accordion section below the question input.
 * Use the showMetadata prop to control whether metadata is displayed (default: false).
 */
export function QuestionCard({ 
  question,
  questionBilingual,
  isBilingual = false,
  type, 
  options = [],
  optionsBilingual = [],
  questionNumber,
  spec_id,
  required,
  validation,
  constraints,
  optionIds,
  skip_logic,
  scale,
  showMetadata = false,
  onDelete,
  isDeleting = false
}: QuestionCardProps) {
  // Map legacy/API types to supported display types for backward compatibility
  // API returns "select" for dropdowns; QuestionCard expects "dropdown_list"
  const normalizedType: QuestionType = 
    type === "rating" ? "star_rating" :
    type === "text" ? "text_area" :
    type === "choice" ? "radio" :
    type === "select" ? "dropdown_list" :
    type;

  // State management for different question types
  const [rating, setRating] = useState<number | undefined>();
  const [textValue, setTextValue] = useState("");
  const [selectedChoice, setSelectedChoice] = useState<string>("");
  const [scaleValue, setScaleValue] = useState<number[]>([scale?.min || 1]);
  const [selectedCheckboxes, setSelectedCheckboxes] = useState<string[]>([]);
  const [selectedDropdown, setSelectedDropdown] = useState<string>("");
  const [choiceSearch, setChoiceSearch] = useState("");
  const [emojiValue, setEmojiValue] = useState<number | undefined>();
  const [rankedItems, setRankedItems] = useState<string[]>([]);
  const [numberValue, setNumberValue] = useState<string>("");
  const [emailValue, setEmailValue] = useState<string>("");
  const [checkboxValue, setCheckboxValue] = useState<boolean>(false);
  const [numberError, setNumberError] = useState<string | null>(null);
  const [textError, setTextError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);

  // Radix Select disallows empty-string item values ("" is reserved for clearing).
  // API/user data can contain "" or whitespace options; filter them out to avoid runtime crashes.
  const safeDropdownOptions = options.filter(
    (option) => typeof option === "string" && option.trim() !== ""
  );
  const safeDropdownOptionsBilingual = optionsBilingual.filter(
    (option) => option?.en?.trim?.() && option.en.trim() !== ""
  );

  // Extract scale configuration
  const scaleMin = scale?.min ?? 1;
  const scaleMax = scale?.max ?? 5;
  const scaleLabels = scale?.labels ?? {};
  
  // Handle bilingual scale labels - use getBothLanguages to handle both objects and combined strings
  const scaleLabelMinBilingual = scaleLabels.min ? getBothLanguages(scaleLabels.min as any) : { en: String(scaleMin), ar: String(scaleMin) };
  const scaleLabelMaxBilingual = scaleLabels.max ? getBothLanguages(scaleLabels.max as any) : { en: String(scaleMax), ar: String(scaleMax) };
  const scaleLabelMin = scaleLabelMinBilingual.en;
  const scaleLabelMax = scaleLabelMaxBilingual.en;
  const scaleLabelMinAr = scaleLabelMinBilingual.ar;
  const scaleLabelMaxAr = scaleLabelMaxBilingual.ar;

  // Get validation constraints from BE format (validations object)
  const maxLength = validation?.max_length;
  const minLength = validation?.min_length;
  // Regex pattern for email, phone, national_id, postal_code, url, etc.
  const validationPattern = validation?.pattern;
  // Number validation: BE uses minValue/maxValue or min/max
  const numberMin = validation?.minValue ?? validation?.min;
  const numberMax = validation?.maxValue ?? validation?.max;
  // validationMessage can be string or bilingual object {en, ar}
  const validationMessage =
    typeof validation?.validationMessage === "string"
      ? validation.validationMessage
      : validation?.validationMessage?.en || validation?.validationMessage?.ar || "";

  /** Validate text input: required, minLength, pattern (regex). Returns error message or null. */
  const validateTextInput = (val: string): string | null => {
    const trimmed = val.trim();
    if (required && !trimmed) {
      return validationMessage || "This field is required.";
    }
    if (!trimmed) return null; // empty and not required: no error
    if (minLength != null && trimmed.length < minLength) {
      return validationMessage || `Please enter at least ${minLength} characters.`;
    }
    if (validationPattern) {
      try {
        const re = new RegExp(validationPattern);
        if (!re.test(trimmed)) {
          return validationMessage || "Please enter a valid value.";
        }
      } catch {
        // Invalid regex: skip pattern check
      }
    }
    return null;
  };

  // Check if there's any metadata to display and if metadata display is enabled
  const components = constraints?.numeric_components as Array<{
    id: string; label: { ar: string; en: string }; minimum: number; maximum: number; integer?: boolean;
  }> | undefined;
  const hasMetadata = showMetadata && (spec_id || required !== undefined || validation || skip_logic || scale || constraints);

  // Handle checkbox list selection
  const handleCheckboxToggle = (option: string) => {
    const exclusive = new Set((constraints?.exclusive_option_ids as string[] | undefined) || []);
    const labels = isBilingual ? optionsBilingual.map(item => item.en) : options;
    const exclusiveLabels = labels.filter((_, index) => exclusive.has(optionIds?.[index] ?? String(index + 1)));
    setSelectedCheckboxes(previous => previous.includes(option)
      ? previous.filter(item => item !== option)
      : exclusiveLabels.includes(option) ? [option]
        : [...previous.filter(item => !exclusiveLabels.includes(item)), option]);
  };

  // Handle rank question - simple implementation with buttons
  const handleRankItem = (item: string) => {
    if (!rankedItems.includes(item)) {
      setRankedItems(prev => [...prev, item]);
    } else {
      setRankedItems(prev => prev.filter(i => i !== item));
    }
  };

  // Debug: Log what QuestionCard received
  if (isBilingual && questionBilingual) {
    console.log("🔍 QuestionCard rendering bilingual:", {
      isBilingual,
      hasQuestionBilingual: !!questionBilingual,
      questionBilingualEn: questionBilingual.en?.substring(0, 50),
      questionBilingualAr: questionBilingual.ar?.substring(0, 50),
      hasOptionsBilingual: optionsBilingual.length > 0,
      firstOptionBilingual: optionsBilingual[0],
      willRenderSeparate: isBilingual && questionBilingual !== null,
    });
  }

  // Check if this is an Arabic-only card (no question number means it's the Arabic version of a bilingual question)
  const isArabicOnly = isBilingual === false && questionNumber === null && question && /[\u0600-\u06FF]/.test(question);
  
  return (
    <div className={`bg-card rounded-2xl shadow-card border border-border p-6 space-y-4 ${isArabicOnly ? 'border-r-4 border-r-brand-olive' : ''}`} dir={isArabicOnly ? 'rtl' : undefined}>
      {/* Question Text */}
      <div className="flex items-start gap-3">
        {questionNumber && (
          <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center flex-shrink-0 font-bold text-sm">
            {questionNumber}
          </div>
        )}
        <div className="flex-1">
          <h3 className="text-lg font-semibold text-foreground">
            {question}
            {required && <span className="text-destructive ml-1">*</span>}
          </h3>
        </div>
        {/* Delete button - only shown if onDelete callback is provided */}
        {onDelete && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onDelete}
            disabled={isDeleting}
            className="text-destructive hover:text-destructive hover:bg-destructive/10 flex-shrink-0"
            aria-label="Delete question"
          >
            {isDeleting ? (
              <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
            ) : (
              <Trash2 className="w-4 h-4" />
            )}
          </Button>
        )}
      </div>

      {/* Question Input Based on Type */}
      <div className="pl-11">
        {/* Scale Question - Slider with labels */}
        {normalizedType === "scale" && (
          <div className="space-y-3">
            <Slider
              value={scaleValue}
              onValueChange={setScaleValue}
              min={scaleMin}
              max={scaleMax}
              step={1}
              className="w-full"
            />
            <div className="space-y-1">
              <div className="flex justify-between text-sm text-muted-foreground">
                <span>{scaleLabelMin}</span>
                <span>{scaleLabelMax}</span>
              </div>
              {isBilingual && (scaleLabelMinAr || scaleLabelMaxAr) && (
                <div className="flex justify-between text-sm text-muted-foreground" dir="rtl">
                  <span>{scaleLabelMaxAr || scaleMax}</span>
                  <span>{scaleLabelMinAr || scaleMin}</span>
                </div>
              )}
            </div>
            <div className="text-center text-sm font-medium">
              Selected: {scaleValue[0]}
            </div>
          </div>
        )}

        {/* Radio Question - Radio button group */}
        {normalizedType === "radio" && (
          (isBilingual && optionsBilingual.length > 0 ? (
            <RadioGroup value={selectedChoice} onValueChange={setSelectedChoice}>
              <div className="space-y-3">
                {optionsBilingual.map((option, idx) => (
                  <div key={idx} className="space-y-1">
                    <div className="flex items-center space-x-2">
                      <RadioGroupItem value={option.en} id={`option-${idx}`} />
                      <Label
                        htmlFor={`option-${idx}`}
                        className="text-base font-normal cursor-pointer"
                      >
                        {option.en}
                      </Label>
                    </div>
                    <div className="flex items-center space-x-2 pl-6" dir="rtl">
                      <Label className="text-base font-normal text-muted-foreground">
                        {option.ar}
                      </Label>
                    </div>
                  </div>
                ))}
              </div>
            </RadioGroup>
          ) : options.length > 0 ? (
            <RadioGroup value={selectedChoice} onValueChange={setSelectedChoice}>
              <div className="space-y-3">
                {options.map((option, idx) => (
                  <div key={idx} className="flex items-center space-x-2">
                    <RadioGroupItem value={option} id={`option-${idx}`} />
                    <Label
                      htmlFor={`option-${idx}`}
                      className="text-base font-normal cursor-pointer"
                    >
                      {option}
                    </Label>
                  </div>
                ))}
              </div>
            </RadioGroup>
          ) : null)
        )}

        {/* Text Field - supports required, min_length, max_length, pattern (regex), validationMessage */}
        {normalizedType === "text_field" && (
          <div className="space-y-1">
            <Input
              type="text"
              value={textValue}
              onChange={(e) => {
                const val = e.target.value;
                setTextValue(val);
                setTextError(validateTextInput(val));
              }}
              onBlur={() => setTextError(validateTextInput(textValue))}
              placeholder="Type your answer here..."
              maxLength={maxLength}
              required={required}
              className={textError ? "border-destructive" : undefined}
            />
            {textError && <p className="text-sm text-destructive">{textError}</p>}
          </div>
        )}

        {/* Text Area - supports required, min_length, max_length, pattern (regex), validationMessage */}
        {normalizedType === "text_area" && (
          <div className="space-y-2">
            <Textarea
              value={textValue}
              onChange={(e) => {
                const val = e.target.value;
                setTextValue(val);
                setTextError(validateTextInput(val));
              }}
              onBlur={() => setTextError(validateTextInput(textValue))}
              placeholder="Type your answer here..."
              className={`min-h-[100px] resize-none ${textError ? "border-destructive" : ""}`}
              maxLength={maxLength}
              required={required}
            />
            {maxLength && (
              <div className="text-xs text-muted-foreground text-right">
                {textValue.length} / {maxLength} characters
              </div>
            )}
            {textError && <p className="text-sm text-destructive">{textError}</p>}
          </div>
        )}

        {/* Checkbox - Single checkbox (for agreement/consent) */}
        {normalizedType === "checkbox" && (
          (isBilingual && optionsBilingual.length > 0 ? (
            <div className="space-y-2">
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="checkbox-single"
                  checked={checkboxValue}
                  onCheckedChange={(checked) => setCheckboxValue(checked === true)}
                />
                <Label
                  htmlFor="checkbox-single"
                  className="text-base font-normal cursor-pointer"
                >
                  {optionsBilingual[0].en}
                </Label>
              </div>
              <div className="flex items-center space-x-2 pl-6" dir="rtl">
                <Label className="text-base font-normal text-muted-foreground">
                  {optionsBilingual[0].ar}
                </Label>
              </div>
            </div>
          ) : (
            <div className="flex items-center space-x-2">
              <Checkbox
                id="checkbox-single"
                checked={checkboxValue}
                onCheckedChange={(checked) => setCheckboxValue(checked === true)}
              />
              <Label
                htmlFor="checkbox-single"
                className="text-base font-normal cursor-pointer"
              >
                {options[0] || "I agree"}
              </Label>
            </div>
          ))
        )}

        {/* Checkbox List - Multiple checkboxes (multi-select) */}
        {normalizedType === "checkbox_list" && (
          (isBilingual && optionsBilingual.length > 0 ? (
            <div className="space-y-3">
              {optionsBilingual.map((option, idx) => (
                <div key={idx} className="space-y-1">
                  <div className="flex items-center space-x-2">
                    <Checkbox
                      id={`checkbox-${idx}`}
                      checked={selectedCheckboxes.includes(option.en)}
                      onCheckedChange={() => handleCheckboxToggle(option.en)}
                    />
                    <Label
                      htmlFor={`checkbox-${idx}`}
                      className="text-base font-normal cursor-pointer"
                    >
                      {option.en}
                    </Label>
                  </div>
                  <div className="flex items-center space-x-2 pl-6" dir="rtl">
                    <Label className="text-base font-normal text-muted-foreground">
                      {option.ar}
                    </Label>
                  </div>
                </div>
              ))}
            </div>
          ) : options.length > 0 ? (
            <div className="space-y-3">
              {options.map((option, idx) => (
                <div key={idx} className="flex items-center space-x-2">
                  <Checkbox
                    id={`checkbox-${idx}`}
                    checked={selectedCheckboxes.includes(option)}
                    onCheckedChange={() => handleCheckboxToggle(option)}
                  />
                  <Label
                    htmlFor={`checkbox-${idx}`}
                    className="text-base font-normal cursor-pointer"
                  >
                    {option}
                  </Label>
                </div>
              ))}
            </div>
          ) : null)
        )}

        {/* Dropdown List - Select dropdown */}
        {normalizedType === "dropdown_list" && (
          constraints?.searchable ? (
            <div className="space-y-2">
              <Input type="search" value={choiceSearch}
                aria-label={/[\u0600-\u06ff]/.test(question ?? "") ? "بحث في الخيارات" : "Search choices"}
                onChange={event => setChoiceSearch(event.target.value)} />
              <Select value={selectedDropdown} onValueChange={setSelectedDropdown}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(isBilingual ? safeDropdownOptionsBilingual.map(option => `${option.en} / ${option.ar}`)
                    : safeDropdownOptions).filter(option => option === selectedDropdown
                      || option.toLocaleLowerCase().includes(choiceSearch.trim().toLocaleLowerCase()))
                    .map(option => <SelectItem key={option} value={option}>{option}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          ) : isBilingual && safeDropdownOptionsBilingual.length > 0 ? (
            <div className="space-y-2">
              <Select value={selectedDropdown} onValueChange={setSelectedDropdown}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select an option..." />
                </SelectTrigger>
                <SelectContent>
                  {safeDropdownOptionsBilingual.map((option, idx) => (
                    <SelectItem key={idx} value={option.en}>
                      {option.en} / {option.ar}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : safeDropdownOptions.length > 0 ? (
            <Select value={selectedDropdown} onValueChange={setSelectedDropdown}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select an option..." />
              </SelectTrigger>
              <SelectContent>
                {safeDropdownOptions.map((option, idx) => (
                  <SelectItem key={idx} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null
        )}

        {/* Star Rating - Interactive star rating component */}
        {normalizedType === "star_rating" && (
          <StarRating
            value={rating}
            onChange={setRating}
            readOnly={false}
          />
        )}

        {/* Emoji Question - Emoji buttons with scale */}
        {normalizedType === "emoji_question" && (
          <div className="space-y-3">
            <div className="flex gap-4 justify-center">
              {Array.from({ length: scaleMax - scaleMin + 1 }, (_, i) => {
                const value = scaleMin + i;
                const emoji = value === scaleMin 
                  ? (scaleLabelMin || "😞")
                  : value === scaleMax
                  ? (scaleLabelMax || "😊")
                  : "😐";
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setEmojiValue(value)}
                    className={`text-4xl transition-transform hover:scale-110 ${
                      emojiValue === value ? "scale-125" : ""
                    }`}
                  >
                    {emoji}
                  </button>
                );
              })}
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-sm text-muted-foreground">
                <span>{scaleLabelMin}</span>
                <span>{scaleLabelMax}</span>
              </div>
              {isBilingual && (scaleLabelMinAr || scaleLabelMaxAr) && (
                <div className="flex justify-between text-sm text-muted-foreground" dir="rtl">
                  <span>{scaleLabelMaxAr || scaleMax}</span>
                  <span>{scaleLabelMinAr || scaleMin}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Rank Question - Simple ranking interface */}
        {normalizedType === "rank" && (
          (isBilingual && optionsBilingual.length > 0 ? (
            <div className="space-y-3">
              <div className="space-y-2">
                {optionsBilingual.map((option, idx) => (
                  <div key={idx} className="space-y-1">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => handleRankItem(option.en)}
                        className={`px-4 py-2 rounded-md border transition-colors ${
                          rankedItems.includes(option.en)
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-background border-border hover:bg-accent"
                        }`}
                      >
                        {rankedItems.indexOf(option.en) !== -1
                          ? `Rank ${rankedItems.indexOf(option.en) + 1}`
                          : "Select"}
                      </button>
                      <span className="flex-1">{option.en}</span>
                    </div>
                    <div className="flex items-center gap-3 pl-16" dir="rtl">
                      <span className="flex-1 text-muted-foreground">{option.ar}</span>
                    </div>
                  </div>
                ))}
              </div>
              {rankedItems.length > 0 && (
                <div className="text-sm text-muted-foreground">
                  Ranked: {rankedItems.join(" → ")}
                </div>
              )}
            </div>
          ) : options.length > 0 ? (
            <div className="space-y-3">
              <div className="space-y-2">
                {options.map((option, idx) => (
                  <div key={idx} className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleRankItem(option)}
                      className={`px-4 py-2 rounded-md border transition-colors ${
                        rankedItems.includes(option)
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-background border-border hover:bg-accent"
                      }`}
                    >
                      {rankedItems.indexOf(option) !== -1
                        ? `Rank ${rankedItems.indexOf(option) + 1}`
                        : "Select"}
                    </button>
                    <span className="flex-1">{option}</span>
                  </div>
                ))}
              </div>
              {rankedItems.length > 0 && (
                <div className="text-sm text-muted-foreground">
                  Ranked: {rankedItems.join(" → ")}
                </div>
              )}
            </div>
          ) : null)
        )}

        {/* Number Input - supports minValue/maxValue and validationMessage from BE */}
        {normalizedType === "number" && (() => {
          if (components?.length) {
            const arabic = /[\u0600-\u06ff]/.test(question ?? "");
            return <div className="space-y-2">
              {components.map(component => <label key={component.id} className="block text-sm">
                {component.label[arabic ? "ar" : "en"]}
                <Input type="number" min={component.minimum} max={component.maximum}
                  step={component.integer ? 1 : "any"} required={required} />
              </label>)}
            </div>;
          }
          const validateNumber = (val: string) => {
            if (!val.trim()) {
              return required ? (validationMessage || "This field is required.") : null;
            }
            const n = Number(val);
            if (!Number.isFinite(n) || validation?.integer && !Number.isInteger(n)) {
              return validationMessage || "Please enter a valid number.";
            }
            if (numberMin != null && n < numberMin) {
              return validationMessage || `Value must be at least ${numberMin}.`;
            }
            if (numberMax != null && n > numberMax) {
              return validationMessage || `Value must be at most ${numberMax}.`;
            }
            return null;
          };
          return (
            <div className="space-y-1">
              <Input
                type="number"
                value={numberValue}
                onChange={(e) => {
                  const val = e.target.value;
                  setNumberValue(val);
                  setNumberError(validateNumber(val));
                }}
                onBlur={() => setNumberError(validateNumber(numberValue))}
                placeholder="Enter a number..."
                required={required}
                min={numberMin}
                max={numberMax}
                step={validation?.integer ? 1 : "any"}
                className={numberError ? "border-destructive" : undefined}
              />
              {numberError && (
                <p className="text-sm text-destructive">{numberError}</p>
              )}
            </div>
          );
        })()}

        {/* Email Input - supports required, pattern (regex), validationMessage */}
        {normalizedType === "email" && (
          <div className="space-y-1">
            <Input
              type="email"
              value={emailValue}
              onChange={(e) => {
                const val = e.target.value;
                setEmailValue(val);
                setEmailError(validateTextInput(val));
              }}
              onBlur={() => setEmailError(validateTextInput(emailValue))}
              placeholder="Enter your email..."
              required={required}
              className={emailError ? "border-destructive" : undefined}
            />
            {emailError && <p className="text-sm text-destructive">{emailError}</p>}
          </div>
        )}
      </div>

      {/* Expandable Metadata Section */}
      {hasMetadata && (
        <Accordion type="single" collapsible className="w-full">
          <AccordionItem value="metadata" className="border-none">
            <AccordionTrigger className="text-sm text-muted-foreground hover:no-underline py-2">
              <span>View Question Metadata</span>
            </AccordionTrigger>
            <AccordionContent>
              <div className="pl-11 space-y-3 pt-2 border-t border-border">
                {/* Spec ID */}
                {spec_id && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                      Spec ID:
                    </span>
                    <Badge variant="outline" className="font-mono text-xs">
                      {spec_id}
                    </Badge>
                  </div>
                )}

                {/* Required Status */}
                {required !== undefined && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                      Required:
                    </span>
                    <Badge variant={required ? "default" : "secondary"}>
                      {required ? "Required" : "Optional"}
                    </Badge>
                  </div>
                )}

                {/* Scale Information */}
                {scale && (
                  <div className="space-y-1">
                    <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider block">
                      Scale:
                    </span>
                    <div className="bg-muted/50 rounded-md p-2 font-mono text-xs">
                      {typeof scale === "object" ? (
                        <pre className="whitespace-pre-wrap">{JSON.stringify(scale, null, 2)}</pre>
                      ) : (
                        <span>{String(scale)}</span>
                      )}
                    </div>
                  </div>
                )}

                {/* Validation Rules */}
                {validation && (
                  <div className="space-y-1">
                    <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider block">
                      Validation:
                    </span>
                    <div className="bg-muted/50 rounded-md p-2 font-mono text-xs">
                      <pre className="whitespace-pre-wrap">{JSON.stringify(validation, null, 2)}</pre>
                    </div>
                  </div>
                )}

                {/* Skip Logic */}
                {constraints && Object.keys(constraints).length > 0 && (
                  <div className="space-y-1">
                    <span className="text-xs font-medium text-muted-foreground block">Control constraints</span>
                    <pre className="whitespace-pre-wrap rounded-md bg-muted/50 p-2 text-xs">{JSON.stringify(constraints, null, 2)}</pre>
                  </div>
                )}
                {skip_logic && (
                  <div className="space-y-1">
                    <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider block">
                      Skip Logic:
                    </span>
                    <div className="bg-muted/50 rounded-md p-2 font-mono text-xs">
                      <pre className="whitespace-pre-wrap">{JSON.stringify(skip_logic, null, 2)}</pre>
                    </div>
                  </div>
                )}
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
    </div>
  );
}

