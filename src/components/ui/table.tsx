import * as React from "react";

import { cn } from "@/lib/utils";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";

const TableLabelsContext = React.createContext<React.ReactNode[]>([]);

function collectHeads(node: React.ReactNode): React.ReactNode[] {
  const labels: React.ReactNode[] = [];
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement<{ children?: React.ReactNode }>(child)) return;
    if ((child.type as { displayName?: string }).displayName === "TableHead") {
      labels.push(child.props.children);
      return;
    }
    labels.push(...collectHeads(child.props.children));
  });
  return labels;
}

const Table = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, children, ...props }, ref) => {
    const labels = collectHeads(children);
    return (
      <TableLabelsContext.Provider value={labels}>
        <div
          ref={ref}
          role="table"
          className={cn("w-full text-sm", className)}
          {...props}
        >
          {children}
        </div>
      </TableLabelsContext.Provider>
    );
  },
);
Table.displayName = "Table";

const TableHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} role="rowgroup" className={cn("sr-only", className)} {...props} />
));
TableHeader.displayName = "TableHeader";

const TableBody = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    role="rowgroup"
    className={cn("grid items-start gap-2.5 sm:grid-cols-2 xl:grid-cols-3", className)}
    {...props}
  />
));
TableBody.displayName = "TableBody";

const TableFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    role="rowgroup"
    className={cn("mt-2.5 grid items-start gap-2.5 font-medium sm:grid-cols-2 xl:grid-cols-3", className)}
    {...props}
  />
));
TableFooter.displayName = "TableFooter";

const TableRow = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, children, ...props }, ref) => {
    const labels = React.useContext(TableLabelsContext);
    const [open, setOpen] = React.useState(false);
    const cells = React.Children.toArray(children);
    const hasDetails = cells.length > 3;
    return (
      <div
        ref={ref}
        role="row"
        className={cn(
          "group min-w-0 overflow-hidden rounded-xl border border-s-4 border-border/80 border-s-primary bg-card shadow-sm transition-all hover:border-primary/30 data-[state=selected]:border-primary",
          open && "border-primary/50 shadow-md",
          className,
        )}
        {...props}
      >
        <div className={cn("grid grid-cols-2 gap-x-3 gap-y-2 border-b border-border/50 p-3 [&>*:first-child]:col-span-2", open && "bg-accent/35")}>
          {cells.slice(0, 3).map((child, index) =>
            React.isValidElement<TableCellProps>(child) && (child.type as { displayName?: string }).displayName === "TableCell"
              ? React.cloneElement(child, { cardLabel: labels[index], summary: true })
              : child,
          )}
        </div>
        {open && hasDetails ? (
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 border-b border-dashed bg-muted/35 p-3">
            {cells.slice(3).map((child, index) =>
              React.isValidElement<TableCellProps>(child) && (child.type as { displayName?: string }).displayName === "TableCell"
                ? React.cloneElement(child, { cardLabel: labels[index + 3] })
                : child,
            )}
          </div>
        ) : null}
        {hasDetails ? (
          <Button type="button" variant="ghost" className="h-9 w-full rounded-none text-xs text-primary hover:bg-muted" aria-expanded={open} onClick={(event) => { event.stopPropagation(); setOpen((value) => !value); }}>
            {open ? "إغلاق التفاصيل" : "عرض التفاصيل"}
            <ChevronDown className={cn("transition-transform duration-200", open && "rotate-180")} />
          </Button>
        ) : null}
      </div>
    );
  },
);
TableRow.displayName = "TableRow";

const TableHead = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    role="columnheader"
    className={cn(
      "font-medium text-muted-foreground",
      className,
    )}
    {...props}
  />
));
TableHead.displayName = "TableHead";

type TableCellProps = React.TdHTMLAttributes<HTMLTableCellElement> & {
  cardLabel?: React.ReactNode;
  summary?: boolean;
};

const TableCell = React.forwardRef<
  HTMLDivElement,
  TableCellProps
>(({ className, children, cardLabel, summary, colSpan: _colSpan, rowSpan: _rowSpan, ...props }, ref) => (
  <div
    ref={ref}
    role="cell"
    className={cn(
      summary ? "min-w-0" : "min-w-0 border-b border-border/60 pb-1.5 text-start last:border-0 last:pb-0",
      className,
    )}
    {...(props as React.HTMLAttributes<HTMLDivElement>)}
  >
    {cardLabel != null && cardLabel !== "" ? (
      <span className={cn("mb-0.5 block min-w-0 truncate text-[11px] font-medium text-muted-foreground")}>{cardLabel}</span>
    ) : null}
    <div className={cn("min-w-0 break-words", summary && "font-semibold text-secondary")}> 
      {children}
    </div>
  </div>
));
TableCell.displayName = "TableCell";

const TableCaption = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("mt-4 text-sm text-muted-foreground", className)} {...props} />
));
TableCaption.displayName = "TableCaption";

export { Table, TableHeader, TableBody, TableFooter, TableHead, TableRow, TableCell, TableCaption };
