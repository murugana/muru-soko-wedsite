import { render, screen } from "@testing-library/react";
test("renders", () => {
  render(<p>Muru &amp; Soko</p>);
  expect(screen.getByText("Muru & Soko")).toBeInTheDocument();
});
