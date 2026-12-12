import { Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Props = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  // Defaults to clearing the field; browse also clears the URL query.
  onClear?: () => void;
  placeholder?: string;
  iconSubmit?: boolean;
  filter?: React.ReactNode;
};

export function SearchBar({
  value,
  onChange,
  onSubmit,
  onClear,
  placeholder = "Search guides, objectives...",
  iconSubmit = false,
  filter,
}: Props) {
  return (
    <form
      role="search"
      className="flex gap-2 sm:gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {iconSubmit && (
        <button type="submit" aria-label="Search">
          <Search size={20} aria-hidden />
        </button>
      )}
      <div className="relative flex-1 rounded-md">
        {!iconSubmit && (
          <Search className="absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground sm:left-4 sm:h-4 sm:w-4" />
        )}

        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-label={placeholder}
          placeholder={placeholder}
          className="h-9 pr-9 pl-9 text-xs sm:h-14 sm:pr-12 sm:pl-11 sm:text-base"
        />

        {value && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => (onClear ? onClear() : onChange(""))}
            className="absolute top-1/2 right-2 -translate-y-1/2 p-1 text-muted-foreground hover:bg-muted sm:right-3"
          >
            <X className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          </button>
        )}
      </div>

      {filter}

      {!iconSubmit && (
        <Button
          type="submit"
          className="btn-pri h-9 px-4 text-xs sm:h-14 sm:px-8 sm:text-sm"
        >
          Search
        </Button>
      )}
    </form>
  );
}
